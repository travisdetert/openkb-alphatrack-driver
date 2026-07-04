// What we know about the AlphaTrack's 12-byte input packet, encoded so the UI can show
// confidence honestly. Source of truth: ../../../docs/PROTOCOL.md. Update both together.

export type Confidence = 'confirmed' | 'assumed' | 'unknown'

export interface ByteInfo {
  index: number
  label: string
  role: 'status' | 'buttons' | 'encoder' | 'footer' | 'unused'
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
  { index: 6, label: 'encoder', role: 'encoder', confidence: 'assumed', detail: 'Wraps 0..255 on continuous rotation. Idle ~0xe5.' },
  { index: 7, label: 'encoder / touch', role: 'encoder', confidence: 'unknown', detail: 'Idle ~0x80. Second encoder or fader touch — TBD.' },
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
  confidence: 'unknown' as Confidence,
  note: 'Fader byte(s) NOT yet identified — the old bytes-4/5 guess was wrong (those are buttons). Needs an isolated fader-slide capture.',
}
