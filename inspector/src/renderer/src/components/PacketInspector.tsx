import { BYTE_MODEL, CONF_COLOR } from '../knowledge'

export function PacketInspector({ bytes, changed }: { bytes: number[]; changed: number[] }) {
  return (
    <div className="packet">
      {BYTE_MODEL.map((b) => {
        const val = bytes[b.index] ?? 0
        const isChanged = changed.includes(b.index)
        return (
          <div
            key={b.index}
            className={`byte ${isChanged ? 'flash' : ''}`}
            title={`byte ${b.index} — ${b.role} (${b.confidence})\n${b.detail}`}
            style={{ borderColor: CONF_COLOR[b.confidence] }}
          >
            <div className="byteIdx">{b.index}</div>
            <div className="byteHex" style={{ color: isChanged ? '#fff' : undefined }}>
              {val.toString(16).padStart(2, '0')}
            </div>
            <div className="byteBin">{val.toString(2).padStart(8, '0')}</div>
            <div className="byteLabel" style={{ color: CONF_COLOR[b.confidence] }}>{b.label}</div>
          </div>
        )
      })}
    </div>
  )
}
