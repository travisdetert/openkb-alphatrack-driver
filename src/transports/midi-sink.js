// Sink transport: owns the virtual MIDI port pair and speaks Mackie Control (MCU).
// The driver creates a virtual OUTPUT (the DAW sees it as a MIDI source to read the
// surface) and a virtual INPUT (the DAW sees a destination to send feedback to).
// Uses @julusian/midi (RtMidi) — CoreMIDI virtual ports on macOS, ALSA on Linux (ADR-0002).
//
// Implements the MCU host-connection handshake so a DAW (Logic) recognizes the surface:
// the DAW sends a Device Query (SysEx); we answer with a Host Connection Query carrying a
// serial + challenge; the DAW replies; we confirm. Without this, Logic reports it "can't
// scan" the surface. Protocol: F0 00 00 66 <devId> <cmd> ... F7 (devId 0x14 = MCU).
//
// Emits:
//   'feedback'  { kind: 'fader'|'led'|'connected'|'raw', ... }
//   'error'     Error

const { EventEmitter } = require('events');
const midi = require('@julusian/midi');

const PORT_NAME = 'AlphaTrack MCU';

// MCU status bytes on channel 0 (fader/master channel = 0).
const PITCH_BEND = 0xe0; // fader position, 14-bit
const NOTE_ON = 0x90;    // buttons / touch (velocity 0x7f=on, 0x00=off)
const CC = 0xb0;         // V-Pot (encoder) relative

// Handshake SysEx: F0 00 00 66 <devId> <cmd> ... F7
const MANU = [0x00, 0x00, 0x66];
const _DEV_MCU = 0x14; // MCU master device id — kept for protocol reference (replies hardcode it)
const CMD = { DEVICE_QUERY: 0x00, HOST_CONN_QUERY: 0x01, HOST_CONN_REPLY: 0x02, HOST_CONN_CONFIRM: 0x03, LCD: 0x12, VERSION_REQ: 0x13, VERSION_REPLY: 0x14 };
const SERIAL = [0x41, 0x6c, 0x70, 0x68, 0x61, 0x54, 0x6b]; // "AlphaTk" (7 ASCII bytes)
const CHALLENGE = [0x01, 0x02, 0x03, 0x04];                // any 7-bit values; DAW computes the response, we don't validate
const VERSION = [0x31, 0x2e, 0x30, 0x2e, 0x30];            // "1.0.0"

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
    // RtMidi ignores SysEx by default — enable it so we receive the DAW's Device Query.
    this._in.ignoreTypes(false, true, true); // (sysex=receive, timing=ignore, activeSensing=ignore)
    this._in.on('message', (_dt, msg) => this._decode(msg));
    this._in.openVirtualPort(PORT_NAME);

    // Answer Logic's Device Query only (see _decode) — do NOT also push an unsolicited Host
    // Connection Query. Announcing while Logic is scanning can double-register the surface,
    // which is a known way to leave it without an active master section (no transport/V-Pots).
  }

  send(bytes) {
    if (this._out && bytes) this._out.sendMessage(bytes);
  }

  _sysex(devId, cmd, params = []) {
    this.send([0xf0, ...MANU, devId, cmd, ...params, 0xf7]);
  }

  _decode(msg) {
    if (!msg || msg.length === 0) return;

    // --- MCU handshake SysEx ---
    if (msg[0] === 0xf0) {
      if (msg[1] === MANU[0] && msg[2] === MANU[1] && msg[3] === MANU[2]) {
        const devId = msg[4];      // echo whatever the DAW used (0x10 or 0x14)
        const cmd = msg[5];
        if (cmd === CMD.DEVICE_QUERY) {
          this._sysex(devId, CMD.HOST_CONN_QUERY, [...SERIAL, ...CHALLENGE]);
        } else if (cmd === CMD.HOST_CONN_REPLY) {
          this._sysex(devId, CMD.HOST_CONN_CONFIRM, SERIAL);
          console.log('[mcu] host connection confirmed — DAW recognized the surface');
          this.emit('feedback', { kind: 'connected' });
        } else if (cmd === CMD.VERSION_REQ) {
          this._sysex(devId, CMD.VERSION_REPLY, VERSION);
        } else if (cmd === CMD.LCD) {
          // Scribble-strip update: F0 00 00 66 id 12 <offset> <chars…> F7.
          // offset 0..55 = top row, 56..111 = bottom row of the MCU's 2x56 display.
          this.emit('feedback', { kind: 'lcd', offset: msg[6], bytes: msg.slice(7, msg.length - 1) });
        }
      }
      return;
    }

    // --- runtime MCU feedback ---
    const status = msg[0] & 0xf0;
    if (status === PITCH_BEND) {
      // DAW moving a fader: 14-bit value across data1(LSB)/data2(MSB). In MCU each fader is
      // its OWN MIDI channel (ch0..7 = strips 1-8, ch8 = master). We're a single-fader surface
      // that follows the SELECTED strip (the bridge tracks it via SELECT notes), so pass the
      // channel through and let the bridge pick the strip.
      const channel = msg[0] & 0x0f;
      const value14 = (msg[1] & 0x7f) | ((msg[2] & 0x7f) << 7);
      this.emit('feedback', { kind: 'fader', channel, value14 });
    } else if (status === NOTE_ON) {
      // LED state for a button/function (velocity 0x7f = lit). For per-strip notes (0..31 =
      // rec/solo/mute/select × 8 strips) the bridge derives strip + function from the note.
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
