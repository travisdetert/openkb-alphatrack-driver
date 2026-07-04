import { useState } from 'react'
import { LED_MASK1, LED_MASK2 } from '../knowledge'

export function Outputs({ connected }: { connected: boolean }) {
  const [m1, setM1] = useState(0)
  const [m2, setM2] = useState(0)
  const [lcd1, setLcd1] = useState('Alpha')
  const [lcd2, setLcd2] = useState('MCU')
  const [fader, setFader] = useState(512)

  const toggle1 = (bit: number) => { const v = m1 ^ bit; setM1(v); window.alphatrack.setLeds(v, m2) }
  const toggle2 = (bit: number) => { const v = m2 ^ bit; setM2(v); window.alphatrack.setLeds(m1, v) }
  const allOff = () => { setM1(0); setM2(0); window.alphatrack.setLeds(0, 0) }

  const sendLcd = () => {
    // ≤5 chars per LCD command; send in position-0 and position-5 chunks per line.
    window.alphatrack.writeLcd(0, 0, lcd1.slice(0, 5))
    window.alphatrack.writeLcd(0, 5, lcd1.slice(5, 10))
    window.alphatrack.writeLcd(1, 0, lcd2.slice(0, 5))
    window.alphatrack.writeLcd(1, 5, lcd2.slice(5, 10))
  }

  return (
    <div className={`outputs ${connected ? '' : 'disabled'}`}>
      <div className="outGroup">
        <h3>LEDs <small>bank 1</small></h3>
        <div className="ledRow">
          {LED_MASK1.map(([name, bit]) => (
            <button key={name} className={`led ${(m1 & bit) ? 'lit' : ''}`} onClick={() => toggle1(bit)}>{name}</button>
          ))}
        </div>
        <h3>LEDs <small>bank 2</small></h3>
        <div className="ledRow">
          {LED_MASK2.map(([name, bit]) => (
            <button key={name} className={`led ${(m2 & bit) ? 'lit' : ''}`} onClick={() => toggle2(bit)}>{name}</button>
          ))}
          <button className="btn ghost" onClick={allOff}>All off</button>
        </div>
      </div>

      <div className="outGroup">
        <h3>LCD <small>2 × 16</small></h3>
        <div className="lcdEditor">
          <input value={lcd1} maxLength={16} onChange={(e) => setLcd1(e.target.value)} placeholder="line 1" />
          <input value={lcd2} maxLength={16} onChange={(e) => setLcd2(e.target.value)} placeholder="line 2" />
          <button className="btn" onClick={sendLcd}>Write</button>
          <button className="btn ghost" onClick={() => window.alphatrack.clearLcd()}>Clear</button>
        </div>
      </div>

      <div className="outGroup">
        <h3>Motorized fader <small>0–1023</small></h3>
        <div className="faderRow">
          <input type="range" min={0} max={1023} value={fader} onChange={(e) => { const v = Number(e.target.value); setFader(v); window.alphatrack.setFader(v) }} />
          <span className="faderVal">{fader}</span>
        </div>
      </div>
    </div>
  )
}
