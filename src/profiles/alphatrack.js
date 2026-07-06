// Declarative device profile — "adding a device is data." Identity + capability + the
// raw USB packet layout for the AlphaTrack. Ported from the workbench and confirmed
// against hardware (openkb-alphatrack-controller: connectors/alphatrack/{constants,protocol}.js).
// See docs/PROTOCOL.md. No logic lives here; the transports read this data.

module.exports = {
  name: 'Frontier Design AlphaTrack',

  usb: {
    vendorId: 0x165b,
    productId: 0xfad1,
    // Not USB-MIDI class-compliant; claim raw interface 0 and use its interrupt endpoints.
    configuration: 1,
    interface: 0,
    inputPacketSize: 12, // device → host (fixed-layout state packet)
    outputPacketSize: 8, // host → device
  },

  capabilities: ['fader', 'faderMotor', 'faderTouch', 'encoder', 'buttons', 'leds', 'lcd'],

  // INPUT: the device sends a fixed 12-byte state packet; fields are byte offsets, not
  // command tags. Transports diff against the previous packet to derive events.
  // Byte map corrected from live capture (2026-07-04) — see docs/PROTOCOL.md.
  input: {
    status: 0,
    buttonBytes: [1, 2, 3, 4, 5], // button bitmasks span bytes 1..5 (momentary)
    fader: 6,                     // fader position, 8-bit (0..255) — CONFIRMED via slide capture
    aux: 7,                       // touch / aux — flickers 0/40/80/c0; semantics TBD
    footer: 11,                   // constant footer (0x38 / 0x58 seen)
  },

  // OUTPUT: 8-byte packets. First byte is the command.
  output: {
    WAKE: 0x00,
    STATUS: 0x01,
    LED: 0x10,        // [0x10, ledMask1, ledMask2, 0...]
    LCD_TEXT: 0x20,   // [0x20, line, position, c0..c4]  (<=5 chars/cmd)
    LCD_CLEAR: 0x30,
    FADER_MOVE: 0x40, // [0x40, pos&0xFF, (pos>>8)&0x03, 0...]
    SET_MODE: 0x60,   // [0x60, mode, 0...]
  },

  fader: { min: 0, max: 1023, inputMax: 255 }, // input position is 8-bit; motor command is 10-bit
  lcd: { lines: 2, columns: 16, maxCharsPerCommand: 5 },

  // Button bit → name, per input byte (bits reused across bytes — keep separate).
  buttons: {
    byte1: { 0x01: 'REC', 0x02: 'SOLO', 0x04: 'MUTE', 0x08: 'SELECT', 0x10: 'PAN', 0x20: 'SEND', 0x40: 'EQ', 0x80: 'PLUGIN' },
    byte2: { 0x01: 'REW', 0x02: 'FFW', 0x04: 'STOP', 0x08: 'PLAY', 0x10: 'RECORD', 0x20: 'LOOP' },
    byte3: { 0x01: 'F1', 0x02: 'F2', 0x04: 'F3', 0x08: 'F4', 0x10: 'SHIFT', 0x20: 'FLIP', 0x40: 'AUTO', 0x80: 'TOUCH' },
  },

  // Init sequence — REQUIRED for the device to start streaming input. Verified against
  // hardware (raw-probe): the STATUS request (0x01) after wake is what makes the device
  // begin reporting; without it the device stays silent. Mirrors the workbench sequence;
  // the LCD/LED greetings are cosmetic but harmless and match proven behavior.
  initSequence: [
    { data: [0x00, 0, 0, 0, 0, 0, 0, 0], delay: 100, description: 'wake' },
    { data: [0x01, 0, 0, 0, 0, 0, 0, 0], delay: 100, description: 'request status (starts input streaming)' },
    { data: [0x30, 0, 0, 0, 0, 0, 0, 0], delay: 50, description: 'clear LCD' },
    { data: [0x10, 0, 0, 0, 0, 0, 0, 0], delay: 50, description: 'all LEDs off' },
    { data: [0x20, 0x00, 0x00, 0x41, 0x6c, 0x70, 0x68, 0x61], delay: 50, description: 'LCD "Alpha"' },
    { data: [0x20, 0x00, 0x05, 0x54, 0x72, 0x61, 0x63, 0x6b], delay: 50, description: 'LCD "Track"' },
    { data: [0x20, 0x01, 0x00, 0x4d, 0x43, 0x55, 0x00, 0x00], delay: 50, description: 'LCD "MCU"' },
    { data: [0x40, 0x02, 0x00, 0, 0, 0, 0, 0], delay: 100, description: 'center fader' },
    { data: [0x60, 0x00, 0, 0, 0, 0, 0, 0], delay: 50, description: 'set normal mode' },
  ],
};
