import { useEffect, useRef, useState } from 'react'
import type { RawFrame, DeviceStatus } from './types'
import { PacketInspector } from './components/PacketInspector'
import { ButtonMatrix } from './components/ButtonMatrix'
import { Encoders } from './components/Encoders'
import { Outputs } from './components/Outputs'
import { FADER_STATUS } from './knowledge'

const IDLE = new Array(12).fill(0)

export default function App() {
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [bytes, setBytes] = useState<number[]>(IDLE)
  const [changed, setChanged] = useState<number[]>([])
  const [packets, setPackets] = useState(0)
  const flashTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const offRaw = window.alphatrack.onRaw((frame: RawFrame) => {
      setBytes(frame.bytes)
      setChanged(frame.changed)
      setPackets((n) => n + 1)
      window.clearTimeout(flashTimer.current)
      flashTimer.current = window.setTimeout(() => setChanged([]), 220)
    })
    const offStatus = window.alphatrack.onStatus((s: DeviceStatus) => {
      setConnected(s.connected)
      setError(s.error)
      if (!s.connected) setBytes(IDLE)
    })
    return () => { offRaw(); offStatus() }
  }, [])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">▮▮▮</span>
          <div>
            <h1>AlphaTrack Inspector</h1>
            <p>Live map of what we know about the device — <span className="conf confirmed">confirmed</span>, <span className="conf assumed">assumed</span>, <span className="conf unknown">unknown</span>.</p>
          </div>
        </div>
        <div className="status">
          <span className={`dot ${connected ? 'on' : 'off'}`} />
          <span className="statusText">{connected ? 'Connected' : 'Waiting for device'}</span>
          <span className="pkts">{packets.toLocaleString()} frames</span>
          <button className="btn" onClick={() => window.alphatrack.rescan()}>Rescan</button>
        </div>
      </header>

      {!connected && (
        <div className="banner">
          {error ? <><b>Not reading the device.</b> {error}</> : 'Looking for the AlphaTrack…'}{' '}
          Make sure it is plugged in and that the headless driver/daemon isn’t holding the USB interface (only one process can claim it). Then press <b>Rescan</b>.
        </div>
      )}

      <main className="grid">
        <section className="card wide">
          <h2>Input packet <small>12 bytes, IN 0x81 — interpreted live</small></h2>
          <PacketInspector bytes={bytes} changed={changed} />
        </section>

        <section className="card">
          <h2>Buttons <small>bytes 1–5 · bit lights up when pressed</small></h2>
          <ButtonMatrix bytes={bytes} />
        </section>

        <section className="card">
          <h2>Fader &amp; aux <small>bytes 6–7</small></h2>
          <Encoders bytes={bytes} />
          <div className="fader-note">
            <span className={`conf ${FADER_STATUS.confidence}`}>fader</span> {FADER_STATUS.note}
          </div>
        </section>

        <section className="card wide">
          <h2>Outputs <small>drive the device to test the write side</small></h2>
          <Outputs connected={connected} />
        </section>
      </main>
    </div>
  )
}
