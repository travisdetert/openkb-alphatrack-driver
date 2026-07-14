// Source transport: owns the raw USB link to the AlphaTrack. Turns the device's fixed
// 12-byte state packets into normalized events, and exposes high-level output commands
// (fader motor / LED / LCD). Ported from the proven workbench connector
// (openkb-alphatrack-controller: src/connectors/alphatrack/alphatrack-usb-connector.js).
//
// Emits:
//   'fader'   { position }              10-bit 0..1023
//   'touch'   { touched, position }
//   'encoder' { delta }                 signed
//   'button'  { name, pressed }
//   'error'   Error
//   'ready'   ()

const { EventEmitter } = require('events');
const usb = require('usb');

class UsbSource extends EventEmitter {
  constructor(profile) {
    super();
    this.profile = profile;
    this._device = null;
    this._interface = null;
    this._in = null;
    this._out = null;
    this._last = null;          // previous 12-byte packet, for change detection
    this._connected = false;    // is the USB device currently claimed + polling?
    this._shuttingDown = false; // set by disconnect() so hotplug doesn't re-open during exit
  }

  async connect() {
    // Bind USB hotplug ONCE so unplug/replug self-heals (see _onDetach/_onAttach). The MIDI
    // side (virtual port + Logic) is unaffected by a replug, so reconnect is transparent.
    if (!this._hotplugBound) {
      this._hotplugBound = true;
      this._attachHandler = (dev) => this._onAttach(dev);
      this._detachHandler = (dev) => this._onDetach(dev);
      // node-usb v2 exposes hotplug on `usb.usb`. If unsupported, the reconnect poll loop
      // (see _handleLoss) still recovers — this just makes detection snappier.
      try {
        usb.usb.on('attach', this._attachHandler);
        usb.usb.on('detach', this._detachHandler);
      } catch { /* hotplug unavailable — poll loop handles it */ }
    }
    await this._open();
  }

  async _open() {
    const { vendorId, productId, configuration, interface: ifaceIndex } = this.profile.usb;

    this._device = usb.getDeviceList().find(
      (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId
    );
    if (!this._device) throw new Error(`AlphaTrack not found (${vendorId.toString(16)}:${productId.toString(16)})`);

    try { this._device.open(); } catch (e) {
      if (!/already open/i.test(e.message)) throw e;
    }

    // Some hosts expose no interfaces until a configuration is selected.
    if (!this._device.interfaces || this._device.interfaces.length === 0) {
      await new Promise((resolve) => this._device.setConfiguration(configuration, () => resolve()));
      await delay(100);
    }
    if (!this._device.interfaces || this._device.interfaces.length === 0) {
      throw new Error('AlphaTrack exposed no USB interfaces (in use by another app?)');
    }

    this._interface = this._device.interfaces[ifaceIndex];
    try {
      if (this._interface.isKernelDriverActive && this._interface.isKernelDriverActive()) {
        this._interface.detachKernelDriver();
      }
    } catch { /* not supported on all platforms */ }

    try { this._interface.claim(); } catch (e) {
      if (!/claimed/i.test(e.message)) throw e;
    }

    this._findEndpoints();
    this._startPolling();
    await this._runInit();
    this._connected = true;
    this.emit('ready');
  }

  _isOurDevice(dev) {
    const { vendorId, productId } = this.profile.usb;
    return !!(dev && dev.deviceDescriptor
      && dev.deviceDescriptor.idVendor === vendorId && dev.deviceDescriptor.idProduct === productId);
  }

  _onDetach(dev) { if (this._isOurDevice(dev)) this._handleLoss('unplugged'); }
  _onAttach(dev) { if (this._isOurDevice(dev)) this._tryReconnect(); }

  // The device went away (unplug, or a NO_DEVICE poll error). Tear down and start polling for
  // its return — a poll loop is used (not just the attach event) so reconnect works even where
  // libusb hotplug doesn't fire; the attach event just makes it snappier.
  _handleLoss(why) {
    if (!this._connected) return;
    this._connected = false;
    this.emit('disconnected', why);
    this._teardown();
    if (!this._reconnectTimer && !this._shuttingDown) {
      this._reconnectTimer = setInterval(() => this._tryReconnect(), 1200);
    }
  }

  async _tryReconnect() {
    if (this._connected || this._shuttingDown || this._reopening) return;
    const { vendorId, productId } = this.profile.usb;
    const present = usb.getDeviceList().some(
      (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId);
    if (!present) return;
    this._reopening = true;
    try {
      await delay(300); // let the OS finish enumerating
      await this._open();
      clearInterval(this._reconnectTimer); this._reconnectTimer = null;
      this.emit('reconnected');
    } catch { /* stay in the loop and try again next tick */ }
    finally { this._reopening = false; }
  }

  _teardown() {
    try { if (this._in) { this._in.stopPoll(); this._in.removeAllListeners(); } } catch { /* */ }
    try { if (this._interface) this._interface.release(true, () => {}); } catch { /* */ }
    try { if (this._device) this._device.close(); } catch { /* */ }
    this._device = this._interface = this._in = this._out = null;
    this._last = null;
  }

  _findEndpoints() {
    for (const ep of this._interface.endpoints) {
      const type = ep.descriptor.bmAttributes & 0x03; // 3=interrupt, 2=bulk
      if (type !== 0x03 && type !== 0x02) continue;
      if (ep.direction === 'in') this._in = ep;
      else if (ep.direction === 'out') this._out = ep;
    }
    if (!this._in || !this._out) throw new Error('AlphaTrack: could not find IN/OUT endpoints');
  }

  _startPolling() {
    this._in.on('data', (data) => this._onPacket(data));
    this._in.on('error', (err) => {
      // A stale handle after unplug spews NO_DEVICE — treat it as a disconnect, don't spam.
      if (/NO_DEVICE|DISCONNECT/i.test(err.message || '')) return this._handleLoss('poll-error');
      this.emit('error', err);
    });
    const size = this._in.descriptor.wMaxPacketSize || 64;
    // Keep MANY transfers in flight so the interrupt IN endpoint is polled continuously. With
    // only 1 transfer, the gap between one completing and the next being resubmitted drops
    // fast (<~50ms) button presses that go down+up between polls — the "flaky button" bug.
    console.log(`[usb] input endpoint bInterval=${this._in.descriptor.bInterval}ms; polling with 8 transfers`);
    this._in.startPoll(8, size);
  }

  async _runInit() {
    // A legacy wake nudge (harmless), then a clean slate + welcome using the real format.
    await this._write([0x00, 0, 0, 0, 0, 0, 0, 0]); await delay(80);
    for (const name of Object.keys(this.profile.lights)) { await this.setLightByName(name, false); await delay(3); }
    await this.writeLcdLine(0, 'AlphaTrack');
    await this.writeLcdLine(1, 'reclaimed! :)');
  }

  _onPacket(raw) {
    const size = this.profile.usb.inputPacketSize;
    let p = Array.from(raw);
    if (p.length < size) return;
    if (p.length > size) p = p.slice(0, size);
    const prev = this._last;
    // Skip only IDLE-to-idle all-zero frames. A button release can land on an all-zero frame
    // (last button up, fader at bottom, not touching) — process that so the release fires. The
    // old blanket all-zero skip swallowed it, leaving the button "down" but never "up".
    if (p.every((b) => b === 0) && prev && prev.every((b) => b === 0)) return;

    this._last = p;
    this.emit('packet', p); // raw 12-byte input frame (for the live dashboard bytestream)
    if (!prev) {
      // First packet: establish a baseline and surface only the initial fader
      // position (so a DAW gets the current fader), without phantom button events.
      this.emit('fader', { position: p[this.profile.input.fader] });
      return;
    }
    this._emitDiff(prev, p);
  }

  _emitDiff(prev, p) {
    const f = this.profile.input;

    // Fader — byte 6, an 8-bit value (0..255). Confirmed by an isolated slide capture.
    if (p[f.fader] !== prev[f.fader]) this.emit('fader', { position: p[f.fader] });

    // Buttons — one 32-bit word big-endian across bytes 2..5, matched to named masks
    // from the kernel driver. Emit each button whose bit changed.
    const word = this._buttonWord(p);
    const prevWord = this._buttonWord(prev);
    if (word !== prevWord) {
      const changed = (word ^ prevWord) >>> 0;
      for (const name in this.profile.buttons) {
        const mask = this.profile.buttons[name];
        if (changed & mask) this.emit('button', { name, pressed: (word & mask) !== 0 });
      }
    }

    // Byte 1 carries a couple of buttons outside the 32-bit word (e.g. one TRACK arrow).
    const b1 = f.buttonsByte1;
    if (b1 && p[1] !== prev[1]) {
      for (const bit of Object.keys(b1)) {
        const m = Number(bit);
        if ((p[1] & m) !== (prev[1] & m)) this.emit('button', { name: b1[bit], pressed: (p[1] & m) !== 0 });
      }
    }

    // Encoders — each byte holds a SIGNED relative delta for one encoder (per-report, not a
    // state: 0x01=+1, 0xff=-1, cleared to 0 after each report). Emit on every non-zero report
    // so fast turns aren't dropped. Touch is TOUCH1/2/3 in the button word.
    const enc = f.encoders;
    if (enc) {
      for (let i = 0; i < enc.length; i++) {
        const raw = p[enc[i]];
        if (raw !== 0) this.emit('encoder', { index: i, delta: raw < 0x80 ? raw : raw - 0x100 });
      }
    }
  }

  _buttonWord(pkt) {
    const [a, b, c, d] = this.profile.input.buttonWordBytes;
    return ((pkt[a] << 24) | (pkt[b] << 16) | (pkt[c] << 8) | pkt[d]) >>> 0;
  }

  // --- outputs (host → device) — real 8-byte format (cmd[0]=0x00; cmd[1] = type) ---

  // LED on/off by LightID index (0..22). One LED per command.
  setLight(id, on) {
    return this._write([0x00, this.profile.output.CMD_LED, id & 0xff, on ? 0x01 : 0x00]);
  }

  setLightByName(name, on) {
    const id = this.profile.lights[name];
    if (id === undefined) return Promise.resolve(false);
    return this.setLight(id, on);
  }

  // Write 4 chars into an LCD cell (0..7; cells 0-3 = row 0, 4-7 = row 1).
  writeLcdCell(cell, text) {
    const s = String(text).padEnd(4).slice(0, 4);
    return this._write([0x00, this.profile.output.CMD_LCD, cell & 0x07,
      s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3), 0x00]);
  }

  // Write a full 16-char row (0 or 1) across its 4 cells.
  async writeLcdLine(row, text) {
    const s = String(text).padEnd(this.profile.lcd.columns).slice(0, this.profile.lcd.columns);
    const base = row ? 4 : 0;
    for (let c = 0; c < 4; c++) await this.writeLcdCell(base + c, s.slice(c * 4, c * 4 + 4));
  }

  // Fader motor. cmd[1]=0x02 engages the motor; the POSITION is a plain 8-bit value (0..255)
  // in byte 2 — the SAME 8-bit scale the device reports back on input byte 6. byte 3 is
  // unused for position. SOLVED 2026-07-07 on hardware (scripts/fader-range.js): byte2=0x7f
  // sits at exactly half travel, byte2=0xff reaches the top. The long-standing "erratic /
  // only reaches partway" bug was a SCALE bug — the old code sent `pos & 0xff` from a 10-bit
  // pos (0..1023), so byte 2 wrapped every 256. The servo holds while the target is streamed
  // (see the bridge hold loop); stop streaming / hand off on touch to release it.
  setFader(position) {
    const pos = Math.max(0, Math.min(0xff, position | 0));
    return this._write([0x00, 0x02, pos & 0xff, 0x00]);
  }

  _write(data) {
    if (!this._out) return Promise.resolve(false);
    const buf = Buffer.alloc(this.profile.usb.outputPacketSize);
    Buffer.from(data).copy(buf, 0, 0, Math.min(data.length, buf.length));
    return new Promise((resolve) => {
      try {
        this._out.transfer(buf, (err) => {
          if (err) { this.emit('error', err); resolve(false); } else resolve(true);
        });
      } catch (e) { this.emit('error', e); resolve(false); }
    });
  }

  async disconnect() {
    this._shuttingDown = true;
    clearInterval(this._reconnectTimer); this._reconnectTimer = null;
    try {
      if (this._attachHandler) usb.usb.removeListener('attach', this._attachHandler);
      if (this._detachHandler) usb.usb.removeListener('detach', this._detachHandler);
    } catch { /* ignore */ }
    try { if (this._in) this._in.stopPoll(); } catch { /* ignore */ }
    try { if (this._interface) await new Promise((r) => this._interface.release(true, () => r())); } catch { /* ignore */ }
    try { if (this._device) this._device.close(); } catch { /* ignore */ }
    this._device = this._interface = this._in = this._out = null;
    this._connected = false;
  }
}

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

module.exports = UsbSource;
