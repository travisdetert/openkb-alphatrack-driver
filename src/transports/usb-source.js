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
    this._last = null; // previous 12-byte packet, for change detection
  }

  async connect() {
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
    this.emit('ready');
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
    this._in.on('error', (err) => this.emit('error', err));
    const size = this._in.descriptor.wMaxPacketSize || 64;
    this._in.startPoll(1, size);
  }

  async _runInit() {
    for (const step of this.profile.initSequence) {
      try { await this._write(step.data); } catch (e) { this.emit('error', e); }
      await delay(step.delay || 50);
    }
  }

  _onPacket(raw) {
    const size = this.profile.usb.inputPacketSize;
    let p = Array.from(raw);
    if (p.length < size) return;
    if (p.length > size) p = p.slice(0, size);
    if (p.every((b) => b === 0)) return;

    const prev = this._last;
    this._last = p;
    if (!prev) {
      // First packet: establish a baseline and surface only the initial fader
      // position (so a DAW gets the current fader), without phantom button/touch events.
      const f = this.profile.input;
      this.emit('fader', { position: (p[f.faderLow] | (p[f.faderHigh] << 8)) & 0x3ff });
      return;
    }
    this._emitDiff(prev, p);
  }

  _emitDiff(prev, p) {
    const f = this.profile.input;

    // Fader
    const pos = (p[f.faderLow] | (p[f.faderHigh] << 8)) & 0x3ff;
    const prevPos = (prev[f.faderLow] | (prev[f.faderHigh] << 8)) & 0x3ff;
    if (pos !== prevPos) this.emit('fader', { position: pos });

    // Touch (0xFF = not touched)
    const touched = p[f.touch] !== 0xff;
    const prevTouched = prev[f.touch] !== 0xff;
    if (touched !== prevTouched) this.emit('touch', { touched, position: p[f.touch] });

    // Encoder (signed delta; report when the reading changes and is nonzero)
    const rawEnc = p[f.encoder];
    const delta = rawEnc > 127 ? rawEnc - 256 : rawEnc;
    if (delta !== 0 && rawEnc !== prev[f.encoder]) this.emit('encoder', { delta });

    // Buttons — diff each byte's bitmask against the previous
    this._emitButtons(this.profile.buttons.byte1, prev[f.buttonsByte1], p[f.buttonsByte1]);
    this._emitButtons(this.profile.buttons.byte2, prev[f.buttonsByte2], p[f.buttonsByte2]);
    this._emitButtons(this.profile.buttons.byte3, prev[f.buttonsByte3], p[f.buttonsByte3]);
  }

  _emitButtons(map, prevMask, mask) {
    for (const bit of Object.keys(map)) {
      const b = Number(bit);
      const now = (mask & b) !== 0;
      const was = (prevMask & b) !== 0;
      if (now !== was) this.emit('button', { name: map[bit], pressed: now });
    }
  }

  // --- outputs (host → device) ---
  setFader(position) {
    const pos = Math.max(this.profile.fader.min, Math.min(this.profile.fader.max, position | 0));
    return this._write([this.profile.output.FADER_MOVE, pos & 0xff, (pos >> 8) & 0x03]);
  }

  setLeds(mask1, mask2 = 0) {
    return this._write([this.profile.output.LED, mask1 & 0xff, mask2 & 0xff]);
  }

  writeLcd(line, position, text) {
    const data = [this.profile.output.LCD_TEXT, line, position];
    const chars = String(text).substring(0, this.profile.lcd.maxCharsPerCommand);
    for (let i = 0; i < chars.length; i++) data[3 + i] = chars.charCodeAt(i);
    return this._write(data);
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
    try { if (this._in) this._in.stopPoll(); } catch { /* ignore */ }
    try { if (this._interface) await new Promise((r) => this._interface.release(true, () => r())); } catch { /* ignore */ }
    try { if (this._device) this._device.close(); } catch { /* ignore */ }
    this._device = this._interface = this._in = this._out = null;
  }
}

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

module.exports = UsbSource;
