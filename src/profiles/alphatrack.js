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
    // A couple of buttons live in byte 1, OUTSIDE the 32-bit word (confirmed via raw
    // capture: one TRACK arrow is byte 1 bit 0). Decoded separately.
    buttonsByte1: { 0x01: 'TRACKNEXT' }, // byte 1 bit 0 = physical RIGHT (►) track arrow
    fader: 6,   // fader position, 8-bit high byte (0..255) — CONFIRMED via slide capture
    aux: 7,     // touch / aux — flickers 0/40/80/c0; semantics TBD
    // Rotary encoders: each is a SIGNED relative delta in its own byte (0x01=+1 CW, 0xff=-1
    // CCW, pulses back to 0 per click) — CONFIRMED via tap capture 2026-07-09. Their touch
    // sensors are TOUCH1/2/3 in the button word (0x08/0x10/0x20).
    encoders: [8, 9, 10],
    footer: 11, // constant footer (0x38 / 0x58 seen)
  },

  // OUTPUT: every command is 8 bytes; cmd[0] is always 0x00 and cmd[1] selects the type.
  // Format confirmed from the userspace driver paired with the kernel module
  // (github.com/harryhaaren/Alphatrack-Linux-Kernel-module).
  //   LED: [0x00, 0x00, lightId(0..22), on?1:0, 0,0,0,0]      (one LED per command)
  //   LCD: [0x00, 0x01, cell(0..7), c0,c1,c2,c3, 0]           (4 chars per cell; 0-3 row 0, 4-7 row 1)
  // The raw fader-MOTOR command is NOT published anywhere — undocumented (see setFader).
  output: { CMD_LED: 0x00, CMD_LCD: 0x01 },

  fader: { min: 0, max: 255, inputMax: 255 }, // input (byte 6) AND motor target are both 8-bit (0..255)
  lcd: { rows: 2, columns: 16, charsPerCell: 4, cells: 8 },

  // LED name → LightID index (0..22), from the kernel driver's enum LightID.
  lights: {
    EQ: 0, OUT: 1, F2: 2, SEND: 3, IN: 4, F1: 5, PAN: 6, SHIFT: 9,
    TRACKMUTE: 10, TRACKSOLO: 11, TRACKREC: 12, READ: 13, WRITE: 14, ANYSOLO: 15,
    AUTO: 16, F4: 17, RECORD: 18, WINDOW: 19, PLUGIN: 20, F3: 21, LOOP: 22,
  },

  // Button name → 32-bit mask, straight from the kernel driver's alphatrack.h.
  // (SHIFT-combo duplicates like PUNCH=SOLO and BATTERY=EQ are omitted.)
  buttons: {
    TRACKPREV: 0x80000000, FLIP: 0x40000000, SHIFT: 0x20000000, STOP: 0x10000000,
    PLAY: 0x08000000, FASTFORWARD: 0x04000000, RECORD: 0x02000000, REWIND: 0x01000000,
    TRACKSOLO: 0x00800000, F2: 0x00400000, F3: 0x00200000, F1: 0x00100000,
    F4: 0x00080000, TRACKMUTE: 0x00040000, TRACKRIGHT: 0x00020000, LOOP: 0x00010000,
    EQ: 0x00004000, TRACKREC: 0x00001000, SEND: 0x00000800, PLUGIN: 0x00000400,
    PAN: 0x00000200, AUTO: 0x00000100, TOUCH1: 0x00000008, TOUCH2: 0x00000010, TOUCH3: 0x00000020,
  },

  // Streaming starts when the IN interrupt poll is submitted — no magic init packet is
  // needed (a legacy "wake" nudge is still sent for safety). See usb-source._runInit,
  // which clears the LEDs and writes a welcome message using the real output format.
};
