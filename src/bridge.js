// The translation core. Maps the normalized AlphaTrack event model ↔ Mackie Control.
// Kept thin: transports do I/O, the bridge maps. MCU note/CC assignments follow the
// standard Mackie Control map (fader/master channel = 0). See docs/PROTOCOL.md.
//
// Implemented in this first slice: fader (both directions, incl. motor feedback), fader
// touch, transport + channel buttons, and the single encoder as V-Pot 1. Other buttons,
// LED, and LCD feedback are marked TODO and no-op safely.

const { MCU } = require('./transports/midi-sink');

// AlphaTrack button name (from the kernel masks) -> MCU note (standard Mackie Control).
const BUTTON_TO_NOTE = {
  // channel-1 strip
  TRACKREC: 0x00, TRACKSOLO: 0x08, TRACKMUTE: 0x10,
  // transport — LOOP toggles Logic's cycle region
  REWIND: 0x5b, FASTFORWARD: 0x5c, STOP: 0x5d, PLAY: 0x5e, RECORD: 0x5f, LOOP: 0x56,
  // Track navigation. We follow Logic's SELECTED track (via SELECT notes), so the arrows must
  // move the SELECTION, not the fader window. Channel/Bank nav (0x30/0x31, 0x2e/0x2f) only move
  // the 8-strip window. MCU cursor Up/Down (0x60/0x61) navigate tracks in Logic — try those.
  TRACKPREV: 0x60, TRACKNEXT: 0x61, // ◄ prev track (cursor up) / ► next track (cursor down)

  // V-Pot assignment (what the encoders control)
  PAN: 0x2a, SEND: 0x29, EQ: 0x2c, PLUGIN: 0x2b,
  // function keys F1-F4
  F1: 0x36, F2: 0x37, F3: 0x38, F4: 0x39,
  // modifiers / misc. FLIP toggles Logic's fader↔V-Pot swap — keep it MAPPED so the swap can
  // always be toggled back off (disabling it once left the surface stuck in flip mode).
  SHIFT: 0x46, FLIP: 0x32, AUTO: 0x4a,
};
const FADER_TOUCH_NOTE = 0x68; // MCU: touch of fader 1 (fader N = 0x68 + N)
const PER_STRIP_BUTTONS = new Set(['TRACKREC', 'TRACKSOLO', 'TRACKMUTE']); // act on the selected strip
// MCU V-Pot assignment notes → mode. Logic lights one to show what the V-Pots control; in the
// "param" modes it fills the scribble strip with the selected channel's parameters.
const VPOT_ASSIGN = { 0x28: 'TRACK', 0x29: 'SEND', 0x2a: 'PAN', 0x2b: 'PLUGIN', 0x2c: 'EQ', 0x2d: 'INST' };
const PARAM_MODES = new Set(['SEND', 'PLUGIN', 'EQ', 'INST']); // V-Pots show per-parameter, not per-track

// DAW → device: MCU note the DAW lights -> AlphaTrack LED name (LightID). Lets Logic's
// mute/solo/rec/automation state light the matching LED on the surface.
const NOTE_TO_LIGHT = {
  0x00: 'TRACKREC', 0x08: 'TRACKSOLO', 0x10: 'TRACKMUTE',
  0x29: 'SEND', 0x2a: 'PAN', 0x2b: 'PLUGIN', 0x2c: 'EQ',
  0x36: 'F1', 0x37: 'F2', 0x38: 'F3', 0x39: 'F4',
  0x46: 'SHIFT', 0x4a: 'READ', 0x4b: 'WRITE',
  0x56: 'LOOP', 0x5f: 'RECORD', 0x73: 'ANYSOLO',
};

class Bridge {
  constructor({ source, sink, profile, dashboard }) {
    this.source = source;
    this.sink = sink;
    this.profile = profile;
    this.dashboard = dashboard || null; // live conceptual-device view (optional)
    this._warned = new Set();
    this._touching = false;   // is the user currently holding the fader?
    this._touchTimer = null;
    // MCU scribble-strip mirror: the DAW's 2x56 display buffer (top 0..55, bottom 56..111).
    this._mcu = new Array(112).fill(0x20);
    this._cells = new Array(8).fill(null); // last-written AlphaTrack LCD cells (diffing)
    this._lcdPending = false;
    this._lightState = {}; // last on/off per LED, to skip Logic's redundant refreshes
    this._vegasRunning = false; // 🎰 Vegas light show owns the device LEDs/LCD while true
    // Fader motor. Encoding SOLVED (7-bit target — see usb-source.setFader). The servo
    // needs its target STREAMED to hold (a one-shot command drifts back), so the hold loop
    // in start() re-sends the target ~33Hz while the user isn't touching the fader.
    this._motorEnabled = true;
    this._faderTarget = null;   // last DAW-commanded 8-bit position, or null
    this._lastFaderSent = null; // last position actually written to the motor (send-on-change)
    this._motorTimer = null;
    // Single-fader follow. Logic treats us as an 8-strip MCU bank; we behave as a 1-channel
    // surface by following whichever strip is SELECTED. Track it, and cache each strip's fader
    // value + [rec,solo,mute] so a select change re-applies the new strip's state to our one
    // fader + 3 LEDs. (Logic pushes the whole bank on connect/select, so the caches fill.)
    this._selectedStrip = 0;
    this._vpotMode = 'PAN'; // active V-Pot assignment (drives what the LCD shows)
    this._stripFader = new Array(16).fill(null);
    this._stripLed = Array.from({ length: 8 }, () => [false, false, false]); // [rec,solo,mute]
    this._vpotRings = new Array(8).fill(null); // Logic's V-Pot ring feedback (CC 0x30-0x37), for the dashboard
  }

  start() {
    // --- device → DAW ---
    this.source.on('fader', (e) => {
      this._beginTouch(); // tell the DAW the user is holding the fader (see below)
      // Send on the SELECTED strip's channel so moving the fader controls the track we're
      // showing — not always strip 0. (Feedback already follows the selected strip.)
      this.sink.send([MCU.PITCH_BEND | this._selectedStrip, ...to14bit(e.position, this.profile.fader.inputMax)]);
      this._pub({ faderInput: e.position });
    });
    this.source.on('encoder', (e) => {
      // The 3 encoders ARE V-Pots 1/2/3 (CC 0x10/0x11/0x12; relative value: bit6 = direction,
      // bits0-5 = ticks). The PAN/SEND/EQ/PLUG-IN/AUTO buttons are the V-Pot ASSIGNMENT — in
      // EQ / Plug-in modes Logic focuses all V-Pots on the SELECTED channel's parameters, so
      // encoder 1/2/3 -> that plugin/EQ's param 1/2/3 (the AlphaTrack's native "3 knobs follow
      // the plugin" behaviour). In Pan/Send modes they're per-channel.
      const cc = 0x10 + (e.index & 0x07);
      this.sink.send([MCU.CC, cc, vpotRelative(e.delta)]);
      this._pub({ lastEncoder: { index: e.index, delta: e.delta, cc } });
    });
    this.source.on('button', (e) => {
      this._pub({ lastButton: { name: e.name, pressed: e.pressed } });
      // Track ◄/► navigate the SELECTION (we follow it): send a SELECT note for the adjacent
      // strip so Logic selects the prev/next track and the surface follows. Works within the
      // current 8-track bank (edges would need a bank shift — a later refinement).
      if (e.name === 'TRACKPREV' || e.name === 'TRACKRIGHT') {
        if (!e.pressed) return; // fire on press only
        // ◄ = TRACKPREV (0x80000000), ► = TRACKRIGHT (0x00020000) — both in the button word.
        const target = Math.max(0, Math.min(7, this._selectedStrip + (e.name === 'TRACKRIGHT' ? 1 : -1)));
        this.sink.send([MCU.NOTE_ON, 0x18 + target, 0x7f]);
        this.sink.send([MCU.NOTE_ON, 0x18 + target, 0x00]);
        return;
      }
      let note = BUTTON_TO_NOTE[e.name];
      if (note === undefined) return this._todo(`button:${e.name}`);
      // Channel-strip buttons (rec/solo/mute) act on the SELECTED strip so they hit the same
      // track the LEDs/fader show. Transport, modes, F-keys are global — sent as-is.
      if (PER_STRIP_BUTTONS.has(e.name)) note += this._selectedStrip;
      this.sink.send([MCU.NOTE_ON, note, e.pressed ? 0x7f : 0x00]);
    });

    // Raw input frame → dashboard bytestream (decode any button live, no tap needed).
    this.source.on('packet', (bytes) => this._pub({ packet: bytes }));

    // On USB reconnect the device was re-init'd (LEDs/LCD cleared) — force a full re-push of
    // the selected strip's state from cache so it snaps back without waiting for DAW changes.
    if (this.dashboard) this.dashboard.setStatus({ device: true });
    this.source.on('disconnected', () => { if (this.dashboard) this.dashboard.setStatus({ device: false }); });
    this.source.on('reconnected', () => {
      if (this.dashboard) this.dashboard.setStatus({ device: true });
      this._lightState = {};                 // clear dedup so LED writes re-send
      this._cells = new Array(8).fill(null); // force LCD re-render
      this._lastFaderSent = null;            // force motor re-send
      this._applySelectedStrip();
    });

    // --- DAW → device ---
    this.sink.on('feedback', (fb) => this._applyFeedback(fb));

    // Motor loop — drive the fader to the DAW target, but ONLY when it actually changes
    // (send-on-change). Re-sending an unchanged target makes the servo micro-hunt (audible
    // constant motion) and floods the output endpoint (starving LED/LCD writes). The servo
    // holds on its own once positioned. Never drive while the user is touching the fader.
    this._motorTimer = setInterval(() => {
      if (!this._motorEnabled || this._touching || this._faderTarget === null) return;
      if (this._faderTarget !== this._lastFaderSent) {
        this._lastFaderSent = this._faderTarget;
        this.source.setFader(this._faderTarget);
      }
    }, 25);
  }

  stop() {
    if (this._motorTimer) clearInterval(this._motorTimer);
    clearTimeout(this._recOffTimer);
    this._motorTimer = null; this._recOffTimer = null;
  }

  _pub(partial) { if (this.dashboard) this.dashboard.update(partial); }

  // Toggle Logic's FLIP (fader↔V-Pot swap) with a momentary press — used to force it OFF at connect.
  _sendFlipToggle() {
    this.sink.send([MCU.NOTE_ON, 0x32, 0x7f]);
    this.sink.send([MCU.NOTE_ON, 0x32, 0x00]);
  }

  // Infer fader touch from movement. MCU surfaces send a touch note so the DAW hands
  // fader control to the user; without it the DAW keeps driving the motor to its own
  // position and the fader fights you back to the bottom. We send touch-on on the first
  // movement and touch-off once the fader goes idle.
  _beginTouch() {
    if (!this._touching) {
      this._touching = true;
      this._touchStrip = this._selectedStrip; // hold on/off must reference the same fader
      this.sink.send([MCU.NOTE_ON, FADER_TOUCH_NOTE + this._touchStrip, 0x7f]);
      this._pub({ touching: true });
    }
    clearTimeout(this._touchTimer);
    this._touchTimer = setTimeout(() => {
      this._touching = false;
      this.sink.send([MCU.NOTE_ON, FADER_TOUCH_NOTE + (this._touchStrip || 0), 0x00]);
      this._pub({ touching: false });
    }, 250);
  }

  _applyFeedback(fb) {
    if (this.dashboard) this.dashboard.tick(); // DAW → device message (health cadence)
    if (this._vegasRunning) return; // the light show owns the LEDs/LCD — don't let DAW feedback fight it
    if (fb.kind === 'fader') {
      // Cache every strip's target, but drive the motor only from the SELECTED strip — so our
      // one fader follows the selected track instead of chasing all 8. The hold loop (start())
      // streams whatever _faderTarget holds; storing one steady target avoids chatter.
      if (fb.channel != null) this._stripFader[fb.channel] = fb.value14;
      if (fb.channel === this._selectedStrip) this._setFaderTarget(fb.value14);
      this._pub({ stripFaders: this._stripFader.slice(0, 9) });
    } else if (fb.kind === 'led') {
      this._applyLed(fb.note, fb.on);
    } else if (fb.kind === 'lcd') {
      this._updateLcd(fb.offset, fb.bytes);
    } else if (fb.kind === 'connected') {
      // Handshake done — Logic dumps surface state (incl. FLIP) right after. A moment later,
      // force flip OFF so the surface never STARTS stuck in the fader↔V-Pot swap. FLIP stays
      // toggleable during use — this only resets it at connect time.
      setTimeout(() => { if (this._flipOn) this._sendFlipToggle(); }, 1500);
    } else if (fb.kind === 'raw') {
      // V-Pot LED-ring feedback from Logic: CC 0x30-0x37 = the ring for strips 0-7. Track it
      // for the dashboard — it reveals which physical strip Logic actually drives per track.
      const b = fb.bytes;
      if (b && (b[0] & 0xf0) === 0xb0 && b[1] >= 0x30 && b[1] <= 0x37) {
        this._vpotRings[b[1] - 0x30] = b[2];
        this._pub({ vpotRings: this._vpotRings.slice() });
      } else {
        this._todo('feedback:raw');
      }
    }
  }

  _setFaderTarget(value14) {
    this._faderTarget = Math.round((value14 / 0x3fff) * this.profile.fader.max);
    this._pub({ faderTarget: this._faderTarget });
  }

  // MCU notes 0..31 are per-strip: 0-7 rec-arm, 8-15 solo, 16-23 mute, 24-31 SELECT (strip =
  // note & 7). We behave as one channel by following the selected strip: its rec/solo/mute
  // drive our 3 LEDs, and a select change re-applies that strip's cached fader + LEDs. Notes
  // >31 are fixed global buttons (transport, modes) mapped straight through NOTE_TO_LIGHT.
  _applyLed(note, on) {
    if (note <= 31) {
      const strip = note & 0x07;
      const func = note >> 3; // 0 rec · 1 solo · 2 mute · 3 select
      if (func === 3) {
        if (on && strip !== this._selectedStrip) { this._selectedStrip = strip; this._applySelectedStrip(); }
        return;
      }
      this._stripLed[strip][func] = on;
      if (strip === this._selectedStrip) this._setStripLed(func, on);
      return;
    }
    if (note === 0x32) this._flipOn = on; // Logic's FLIP (fader↔V-Pot swap) LED state
    if (on && VPOT_ASSIGN[note] && this._vpotMode !== VPOT_ASSIGN[note]) {
      this._vpotMode = VPOT_ASSIGN[note];
      this._scheduleLcd(); // repaint: selected-track name vs the 3 encoder params
    }
    const light = NOTE_TO_LIGHT[note];
    if (light === undefined) return this._todo(`feedback:led:${note}`);
    this._setLight(light, on);
  }

  _setStripLed(func, on) {
    // Solo/mute are solid states — pass straight through. Rec-arm, though, Logic transmits as
    // a BLINK (rapid on/off) for armed tracks; forwarding it 1:1 makes our one REC LED flicker
    // and stick "on". Debounce the OFF so armed (still blinking) = solid on, and only a
    // sustained off (genuinely un-armed) clears it.
    if (func === 0) return this._setRecLed(on);
    this._setLight(['TRACKREC', 'TRACKSOLO', 'TRACKMUTE'][func], on);
  }

  _setRecLed(on) {
    if (on) {
      clearTimeout(this._recOffTimer); this._recOffTimer = null;
      this._setLight('TRACKREC', true);
    } else if (!this._recOffTimer) {
      this._recOffTimer = setTimeout(() => { this._recOffTimer = null; this._setLight('TRACKREC', false); }, 600);
    }
  }

  // De-duplicated LED write — skip Logic's redundant refreshes (it re-blinks constantly).
  _setLight(name, on) {
    if (this._lightState[name] === on) return;
    this._lightState[name] = on;
    if (process.env.LED_DIAG && (name === 'TRACKREC' || name === 'TRACKSOLO' || name === 'TRACKMUTE')) {
      console.log(`[led] ${name}=${on} (selStrip ${this._selectedStrip})`);
    }
    this.source.setLightByName(name, on);
    this._pub({ lights: { [name]: on } });
  }

  // Selection changed → reflect the newly-selected strip on our fader + 3 LEDs + LCD from cache.
  _applySelectedStrip() {
    const s = this._selectedStrip;
    if (this._stripFader[s] != null) this._setFaderTarget(this._stripFader[s]);
    for (let func = 0; func < 3; func++) this._setStripLed(func, this._stripLed[s][func]);
    this._scheduleLcd(); // repaint the LCD with the newly-selected strip's name/value
    this._pub({ selectedStrip: s });
  }

  // Merge an MCU display update into the mirror, then re-render (coalesced ~40ms).
  _updateLcd(offset, bytes) {
    for (let i = 0; i < bytes.length && offset + i < 112; i++) this._mcu[offset + i] = bytes[i];
    this._scheduleLcd();
  }

  _scheduleLcd() {
    if (this._lcdPending) return;
    this._lcdPending = true;
    setTimeout(() => { this._lcdPending = false; this._renderLcd(); }, 40);
  }

  // Show the SELECTED strip on the AlphaTrack's 16x2 LCD: its NAME on line 0, its changing
  // parameter/value on line 1. Each MCU strip is 7 chars wide (8 strips x 7 = 56), so strip S
  // is at columns [S*7 .. S*7+6] — top row = name, bottom row = the value Logic updates live.
  // Writes only the 4-char cells that actually changed.
  _renderLcd() {
    const grab = (base) => {
      let out = '';
      for (let i = 0; i < 7; i++) { const c = this._mcu[base + i]; out += (c >= 0x20 && c < 0x7f) ? String.fromCharCode(c) : ' '; }
      return out;
    };
    let rows;
    if (PARAM_MODES.has(this._vpotMode)) {
      // Encoder-param mode (EQ / Plug-in / Send): show what the 3 encoders control. V-Pots 1-3
      // are scribble cells 0-2 — names on line 0, values on line 1, in three ~5-char columns.
      const col = (base, cell) => grab(base + cell * 7).trim().slice(0, 5).padEnd(5);
      rows = [
        (col(0, 0) + col(0, 1) + col(0, 2)).slice(0, 16),
        (col(56, 0) + col(56, 1) + col(56, 2)).slice(0, 16),
      ];
    } else {
      const s = this._selectedStrip; // Pan/channel mode: the selected track's name + value.
      rows = [grab(s * 7).padEnd(16).slice(0, 16), grab(56 + s * 7).padEnd(16).slice(0, 16)];
    }
    for (let cell = 0; cell < 8; cell++) {
      const text = rows[cell < 4 ? 0 : 1].slice((cell % 4) * 4, (cell % 4) * 4 + 4);
      if (text !== this._cells[cell]) { this._cells[cell] = text; this.source.writeLcdCell(cell, text); }
    }
    this._pub({ lcd: rows });
  }

  // 🎰 VEGAS MODE — a gratuitous LED/LCD light show on the device (triggered from the panel
  // button / POST /command). Mirrors scripts/vegas.js, but runs through the driver's own USB
  // claim (no second claim) and also mirrors the show onto the on-screen panel. DAW feedback is
  // paused via _vegasRunning; Logic's LED/LCD state is snapshotted and restored when it ends.
  async runVegas() {
    if (this._vegasRunning) return; // already showing — ignore re-trigger
    this._vegasRunning = true;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const names = Object.keys(this.profile.lights);
    const ORDER = ['PAN', 'SEND', 'EQ', 'PLUGIN', 'AUTO', 'F1', 'F2', 'F3', 'F4', 'IN', 'OUT',
      'LOOP', 'WINDOW', 'TRACKREC', 'TRACKSOLO', 'TRACKMUTE', 'SHIFT', 'WRITE', 'READ', 'ANYSOLO', 'RECORD']
      .filter((n) => this.profile.lights[n] !== undefined);
    const saved = { ...this._lightState }; // Logic's current LED state — restored afterwards
    const led = async (name, on) => { await this.source.setLightByName(name, on); this._pub({ lights: { [name]: on } }); };
    const lcd = async (a, b) => {
      await this.source.writeLcdLine(0, a); await this.source.writeLcdLine(1, b);
      this._pub({ lcd: [String(a).padEnd(16).slice(0, 16), String(b).padEnd(16).slice(0, 16)] });
    };
    const allOff = async () => { for (const n of names) await led(n, false); };
    try {
      await allOff();
      await lcd('  >>> VEGAS >>>', ' AlphaTrack LIVE');
      for (let p = 0; p < 2 && this._vegasRunning; p++) {               // chase, both directions
        for (const n of ORDER) { if (!this._vegasRunning) break; await led(n, true); await wait(38); await led(n, false); }
        for (let i = ORDER.length - 1; i >= 0 && this._vegasRunning; i--) { await led(ORDER[i], true); await wait(38); await led(ORDER[i], false); }
      }
      for (let i = 0; i < 6 && this._vegasRunning; i++) {               // strobe
        for (const n of names) await led(n, true); await wait(85);
        await allOff(); await wait(85);
      }
      await lcd('  * *  JACKPOT', '  * * $$$ * *');                     // sparkle
      const t0 = Date.now();
      while (this._vegasRunning && Date.now() - t0 < 2600) {
        await led(names[(Math.random() * names.length) | 0], true); await wait(30);
        await led(names[(Math.random() * names.length) | 0], false); await wait(16);
      }
    } catch { /* device write errors during the show are non-fatal */ }
    // --- restore: clear the board, then re-apply Logic's snapshot to device + panel ---
    this._vegasRunning = false;
    for (const n of names) { try { await this.source.setLightByName(n, false); } catch { /* */ } }
    this._pub({ lights: Object.fromEntries(names.map((n) => [n, false])) });
    for (const [name, on] of Object.entries(saved)) { try { await this.source.setLightByName(name, on); } catch { /* */ } }
    this._pub({ lights: saved });
    this._lightState = saved;
    this._cells = new Array(8).fill(null);
    this._renderLcd();
  }

  _todo(key) {
    if (this._warned.has(key)) return;
    this._warned.add(key);
    console.log(`[bridge] not yet mapped: ${key} (first occurrence only)`);
  }
}

// 10-bit fader position -> MCU 14-bit pitch-bend [LSB, MSB].
function to14bit(position, max) {
  const v = Math.max(0, Math.min(0x3fff, Math.round((position / max) * 0x3fff)));
  return [v & 0x7f, (v >> 7) & 0x7f];
}

// Signed encoder delta -> MCU V-Pot relative value (bit6 = direction, bits0-5 = ticks).
function vpotRelative(delta) {
  const ticks = Math.min(0x3f, Math.abs(delta));
  return delta < 0 ? 0x40 | ticks : ticks;
}

module.exports = Bridge;
