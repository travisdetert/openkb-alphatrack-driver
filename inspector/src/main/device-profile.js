// Self-contained AlphaTrack profile for the inspector (mirrors the driver's
// src/profiles/alphatrack.js; kept independent so the app has no cross-package
// bundling dependency). Source of truth for the byte map is ../../../docs/PROTOCOL.md.

export default {
  usb: {
    vendorId: 0x165b,
    productId: 0xfad1,
    configuration: 1,
    interface: 0,
    inputPacketSize: 12,
    outputPacketSize: 8,
  },
  output: {
    LED: 0x10,
    LCD_TEXT: 0x20,
    LCD_CLEAR: 0x30,
    FADER_MOVE: 0x40,
    SET_MODE: 0x60,
  },
  // Full init is REQUIRED for the device to start streaming input (the 0x01 status
  // request is the trigger — verified via raw capture).
  initSequence: [
    [0x00, 0, 0, 0, 0, 0, 0, 0],
    [0x01, 0, 0, 0, 0, 0, 0, 0],
    [0x30, 0, 0, 0, 0, 0, 0, 0],
    [0x10, 0, 0, 0, 0, 0, 0, 0],
    [0x20, 0x00, 0x00, 0x41, 0x6c, 0x70, 0x68, 0x61],
    [0x20, 0x00, 0x05, 0x54, 0x72, 0x61, 0x63, 0x6b],
    [0x20, 0x01, 0x00, 0x4d, 0x43, 0x55, 0x00, 0x00],
    [0x40, 0x02, 0x00, 0, 0, 0, 0, 0],
    [0x60, 0x00, 0, 0, 0, 0, 0, 0],
  ],
}
