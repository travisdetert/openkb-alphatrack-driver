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
    // 32-bit button word, big-endian across packet bytes 2..5 (byte 2 = MSB):
    //   word = (p[2]<<24)|(p[3]<<16)|(p[4]<<8)|p[5]
    // matched against the `buttons` masks below. Byte order CONFIRMED 2026-07-05 by
    // pressing PLAY/STOP/MUTE/SOLO; masks are from the Linux kernel driver
    // (drivers/staging/frontier/alphatrack.h).
    buttonWordBytes: [2, 3, 4, 5],
    fader: 6,   // fader position, 8-bit high byte (0..255) — CONFIRMED via slide capture
    aux: 7,     // touch / aux — flickers 0/40/80/c0; semantics TBD
    footer: 11, // constant footer (0x38 / 0x58 seen)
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

  // Button name → 32-bit mask, straight from the kernel driver's alphatrack.h.
  // (SHIFT-combo duplicates like PUNCH=SOLO and BATTERY=EQ are omitted.)
  buttons: {
    TRACKLEFT: 0x80000000, FLIP: 0x40000000, SHIFT: 0x20000000, STOP: 0x10000000,
    PLAY: 0x08000000, FASTFORWARD: 0x04000000, RECORD: 0x02000000, REWIND: 0x01000000,
    TRACKSOLO: 0x00800000, F2: 0x00400000, F3: 0x00200000, F1: 0x00100000,
    F4: 0x00080000, TRACKMUTE: 0x00040000, TRACKRIGHT: 0x00020000, LOOP: 0x00010000,
    EQ: 0x00004000, TRACKREC: 0x00001000, SEND: 0x00000800, PLUGIN: 0x00000400,
    PAN: 0x00000200, AUTO: 0x00000100, TOUCH1: 0x00000008, TOUCH2: 0x00000010, TOUCH3: 0x00000020,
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
