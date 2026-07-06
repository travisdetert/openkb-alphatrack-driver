// What we know about the AlphaTrack's 12-byte input packet, encoded so the UI can show
// confidence honestly. Source of truth: ../../../docs/PROTOCOL.md. Update both together.

export type Confidence = 'confirmed' | 'assumed' | 'unknown'

export interface ByteInfo {
  index: number
  label: string
  role: 'status' | 'buttons' | 'fader' | 'aux' | 'encoder' | 'footer' | 'unused'
  confidence: Confidence
  detail: string
}

// 12-byte IN packet model (corrected from live capture 2026-07-04).
export const BYTE_MODEL: ByteInfo[] = [
  { index: 0, label: 'status', role: 'status', confidence: 'assumed', detail: '0x00 at rest' },
  { index: 1, label: 'buttons A', role: 'buttons', confidence: 'confirmed', detail: 'REC = bit0 (0x01), confirmed. Other bits TBD.' },
  { index: 2, label: 'buttons B', role: 'buttons', confidence: 'confirmed', detail: '0x20 observed. Names TBD.' },
  { index: 3, label: 'buttons C', role: 'buttons', confidence: 'confirmed', detail: '0x80, 0x04 observed. Names TBD.' },
  { index: 4, label: 'buttons D', role: 'buttons', confidence: 'confirmed', detail: '0x01/02/04/08/10/40 observed. Names TBD.' },
  { index: 5, label: 'buttons E', role: 'buttons', confidence: 'confirmed', detail: '0x40 observed. Names TBD.' },
  { index: 6, label: 'fader', role: 'fader', confidence: 'confirmed', detail: 'Fader position — 8-bit (0..255). Confirmed via isolated slide capture 2026-07-04.' },
  { index: 7, label: 'touch / aux', role: 'aux', confidence: 'unknown', detail: 'Flickers 0x00/40/80/c0 while handling the fader — touch sensor or aux flag, TBD.' },
  { index: 8, label: '—', role: 'unused', confidence: 'unknown', detail: '0x00 so far.' },
  { index: 9, label: '—', role: 'unused', confidence: 'unknown', detail: '0x00 so far.' },
  { index: 10, label: '—', role: 'unused', confidence: 'unknown', detail: '0x00 so far.' },
  { index: 11, label: 'footer', role: 'footer', confidence: 'confirmed', detail: 'Constant 0x38.' },
]

// Button matrix: bytes 1..5, 8 bits each. Known bit names go here; unknown stay blank.
export const BUTTON_BYTES = [1, 2, 3, 4, 5]
export const KNOWN_BUTTONS: Record<string, string> = {
  '1:0': 'REC', // byte1 bit0 confirmed
}

// Outputs we can drive (from the workbench; the LED walk in scripts/led-test.js verifies).
export const LED_MASK1 = [
  ['REC', 0x01], ['SOLO', 0x02], ['MUTE', 0x04], ['SELECT', 0x08],
  ['PAN', 0x10], ['SEND', 0x20], ['EQ', 0x40], ['PLUGIN', 0x80],
] as const
export const LED_MASK2 = [
  ['AUTO', 0x01], ['TOUCH', 0x02], ['READ', 0x04], ['WRITE', 0x08], ['TRIM', 0x10], ['LATCH', 0x20],
] as const

export const CONF_COLOR: Record<Confidence, string> = {
  confirmed: '#3fb950',
  assumed: '#d29922',
  unknown: '#6e7681',
}

export const FADER_STATUS = {
  confidence: 'confirmed' as Confidence,
  note: 'Fader = byte 6 (8-bit, 0..255) — confirmed by an isolated slide capture. Byte 7 is a touch/aux flag (TBD). The old bytes-4/5 guess was buttons.',
}
