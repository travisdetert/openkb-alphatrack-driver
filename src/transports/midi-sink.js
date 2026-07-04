// Sink transport: owns the virtual MIDI port pair and speaks Mackie Control (MCU).
// The driver creates a virtual OUTPUT (the DAW sees it as a MIDI source to read the
// surface) and a virtual INPUT (the DAW sees a destination to send feedback to).
// Uses @julusian/midi (RtMidi) — CoreMIDI virtual ports on macOS, ALSA on Linux (ADR-0002).
//
// Emits:
//   'feedback' { kind: 'fader'|'led'|'lcd'|'raw', ... }  // decoded DAW → surface intent
//   'error'    Error

const { EventEmitter } = require('events');
const midi = require('@julusian/midi');

const PORT_NAME = 'AlphaTrack MCU';

// MCU status bytes on channel 0 (fader/master channel = 0).
const PITCH_BEND = 0xe0; // fader position, 14-bit
const NOTE_ON = 0x90;    // buttons / touch (velocity 0x7f=on, 0x00=off)
const CC = 0xb0;         // V-Pot (encoder) relative

class MidiSink extends EventEmitter {
  constructor(profile) {
    super();
    this.profile = profile;
    this._out = null;
    this._in = null;
  }

  async open() {
    this._out = new midi.Output();
    this._out.openVirtualPort(PORT_NAME);

    this._in = new midi.Input();
    // MCU feedback from the DAW arrives here.
    this._in.on('message', (_dt, msg) => this._decode(msg));
    this._in.openVirtualPort(PORT_NAME);
  }

  send(bytes) {
    if (this._out && bytes) this._out.sendMessage(bytes);
  }

  _decode(msg) {
    if (!msg || msg.length === 0) return;
    const status = msg[0] & 0xf0;
    if (status === PITCH_BEND) {
      // DAW moving our motorized fader: 14-bit value across data1(LSB)/data2(MSB).
      const value14 = (msg[1] & 0x7f) | ((msg[2] & 0x7f) << 7);
      this.emit('feedback', { kind: 'fader', value14 });
    } else if (status === NOTE_ON) {
      // LED state for a button/function (velocity 0x7f = lit).
      this.emit('feedback', { kind: 'led', note: msg[1], on: (msg[2] || 0) >= 0x40 });
    } else {
      this.emit('feedback', { kind: 'raw', bytes: msg });
    }
  }

  async close() {
    try { if (this._out) this._out.closePort(); } catch { /* ignore */ }
    try { if (this._in) this._in.closePort(); } catch { /* ignore */ }
    this._out = this._in = null;
  }
}

module.exports = MidiSink;
module.exports.PORT_NAME = PORT_NAME;
module.exports.MCU = { PITCH_BEND, NOTE_ON, CC };
