function Gauge({ label, value, byteIdx }: { label: string; value: number; byteIdx: number }) {
  const pct = Math.round((value / 255) * 100)
  return (
    <div className="gauge" title={`byte ${byteIdx} = ${value} (0x${value.toString(16).padStart(2, '0')})`}>
      <div className="gaugeTop">
        <span className="gaugeLabel">{label}</span>
        <span className="gaugeVal">{value}</span>
      </div>
      <div className="bar"><div className="barFill" style={{ width: `${pct}%` }} /></div>
      <div className="gaugeByte">byte {byteIdx}</div>
    </div>
  )
}

export function Encoders({ bytes }: { bytes: number[] }) {
  return (
    <div className="encoders">
      <Gauge label="fader position (confirmed)" value={bytes[6] ?? 0} byteIdx={6} />
      <Gauge label="touch / aux (TBD)" value={bytes[7] ?? 0} byteIdx={7} />
    </div>
  )
}
