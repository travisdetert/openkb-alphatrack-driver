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
  // transport
  REWIND: 0x5b, FASTFORWARD: 0x5c, STOP: 0x5d, PLAY: 0x5e, RECORD: 0x5f, LOOP: 0x56,
  // banking (prev/next track)
  TRACKLEFT: 0x30, TRACKRIGHT: 0x31,
  // V-Pot assignment (what the encoders control)
  PAN: 0x2a, SEND: 0x29, EQ: 0x2c, PLUGIN: 0x2b,
  // function keys F1-F4
  F1: 0x36, F2: 0x37, F3: 0x38, F4: 0x39,
  // modifiers / misc
  SHIFT: 0x46, FLIP: 0x32, AUTO: 0x4a,
};
const FADER_TOUCH_NOTE = 0x68; // MCU: touch of fader 1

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
  constructor({ source, sink, profile }) {
    this.source = source;
    this.sink = sink;
    this.profile = profile;
    this._warned = new Set();
    this._touching = false;   // is the user currently holding the fader?
    this._touchTimer = null;
  }

  start() {
    // --- device → DAW ---
    this.source.on('fader', (e) => {
      this._beginTouch(); // tell the DAW the user is holding the fader (see below)
      this.sink.send([MCU.PITCH_BEND, ...to14bit(e.position, this.profile.fader.inputMax)]);
    });
    this.source.on('encoder', (e) => this.sink.send([MCU.CC, 0x10, vpotRelative(e.delta)]));
    this.source.on('button', (e) => {
      const note = BUTTON_TO_NOTE[e.name];
      if (note === undefined) return this._todo(`button:${e.name}`);
      this.sink.send([MCU.NOTE_ON, note, e.pressed ? 0x7f : 0x00]);
    });

    // --- DAW → device ---
    this.sink.on('feedback', (fb) => this._applyFeedback(fb));
  }

  // Infer fader touch from movement. MCU surfaces send a touch note so the DAW hands
  // fader control to the user; without it the DAW keeps driving the motor to its own
  // position and the fader fights you back to the bottom. We send touch-on on the first
  // movement and touch-off once the fader goes idle.
  _beginTouch() {
    if (!this._touching) {
      this._touching = true;
      this.sink.send([MCU.NOTE_ON, FADER_TOUCH_NOTE, 0x7f]);
    }
    clearTimeout(this._touchTimer);
    this._touchTimer = setTimeout(() => {
      this._touching = false;
      this.sink.send([MCU.NOTE_ON, FADER_TOUCH_NOTE, 0x00]);
    }, 250);
  }

  _applyFeedback(fb) {
    if (fb.kind === 'fader') {
      // Motorized fader follows the DAW — but NOT while the user is holding it, or the
      // motor fights the user's hand.
      if (this._touching) return;
      const pos = Math.round((fb.value14 / 0x3fff) * this.profile.fader.max);
      this.source.setFader(pos);
    } else if (fb.kind === 'led') {
      const light = NOTE_TO_LIGHT[fb.note];
      if (light) this.source.setLightByName(light, fb.on);
      else this._todo(`feedback:led:${fb.note}`);
    } else {
      // 'raw' (e.g. LCD scribble-strip sysex / timecode) — TODO: source.writeLcdLine()
      this._todo('feedback:raw');
    }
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
