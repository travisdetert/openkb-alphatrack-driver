// Claims the AlphaTrack, runs the required init, polls the interrupt IN endpoint, and
// emits every CHANGED 12-byte frame as a raw event (the renderer interprets bytes via
// its knowledge model). Also exposes output writes (LED / LCD / fader). Ported from the
// driver's usb-source; the reader deliberately stays "dumb" (raw bytes) so the UI owns
// interpretation and can show confirmed-vs-unknown honestly.

import { EventEmitter } from 'events'
import * as usb from 'usb'

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

class UsbReader extends EventEmitter {
  constructor(profile) {
    super()
    this.profile = profile
    this._device = null
    this._interface = null
    this._in = null
    this._out = null
    this._last = null
  }

  async connect() {
    const { vendorId, productId, configuration, interface: ifaceIndex } = this.profile.usb
    this._device = usb.getDeviceList().find(
      (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId
    )
    if (!this._device) throw new Error('AlphaTrack not found on USB (plugged in? driver/daemon holding it?)')

    try { this._device.open() } catch (e) { if (!/already open/i.test(e.message)) throw e }
    if (!this._device.interfaces || this._device.interfaces.length === 0) {
      await new Promise((r) => this._device.setConfiguration(configuration, () => r()))
      await delay(100)
    }
    if (!this._device.interfaces || this._device.interfaces.length === 0) {
      throw new Error('AlphaTrack exposed no USB interfaces (in use by another app?)')
    }
    this._interface = this._device.interfaces[ifaceIndex]
    try { if (this._interface.isKernelDriverActive && this._interface.isKernelDriverActive()) this._interface.detachKernelDriver() } catch { /* ignore */ }
    try { this._interface.claim() } catch (e) { if (!/claimed/i.test(e.message)) throw e }

    for (const ep of this._interface.endpoints) {
      const t = ep.descriptor.bmAttributes & 0x03
      if (t !== 2 && t !== 3) continue
      if (ep.direction === 'in') this._in = ep; else this._out = ep
    }
    if (!this._in || !this._out) throw new Error('AlphaTrack: could not find IN/OUT endpoints')

    this._in.on('data', (d) => this._onData(d))
    this._in.on('error', (e) => this.emit('error', e))
    this._in.startPoll(1, this._in.descriptor.wMaxPacketSize || 64)

    for (const step of this.profile.initSequence) { await this._write(step); await delay(50) }
    this.emit('status', { connected: true })
  }

  _onData(raw) {
    const size = this.profile.usb.inputPacketSize
    let p = Array.from(raw)
    if (p.length < size) return
    if (p.length > size) p = p.slice(0, size)
    if (p.every((b) => b === 0)) return
    const prev = this._last
    if (prev && p.every((b, i) => b === prev[i])) return
    const changed = prev ? p.map((b, i) => (b !== prev[i] ? i : -1)).filter((i) => i >= 0) : []
    this._last = p
    this.emit('raw', { bytes: p, changed })
  }

  // --- outputs ---
  setLeds(mask1, mask2 = 0) { return this._write([this.profile.output.LED, mask1 & 0xff, mask2 & 0xff]) }
  writeLcd(line, position, text) {
    const data = [this.profile.output.LCD_TEXT, line, position]
    const chars = String(text).substring(0, 5)
    for (let i = 0; i < chars.length; i++) data[3 + i] = chars.charCodeAt(i)
    return this._write(data)
  }
  clearLcd() { return this._write([this.profile.output.LCD_CLEAR]) }
  setFader(position) {
    const pos = Math.max(0, Math.min(1023, position | 0))
    return this._write([this.profile.output.FADER_MOVE, pos & 0xff, (pos >> 8) & 0x03])
  }

  _write(data) {
    if (!this._out) return Promise.resolve(false)
    const buf = Buffer.alloc(this.profile.usb.outputPacketSize)
    Buffer.from(data).copy(buf, 0, 0, Math.min(data.length, buf.length))
    return new Promise((resolve) => {
      try { this._out.transfer(buf, (err) => { if (err) { this.emit('error', err); resolve(false) } else resolve(true) }) }
      catch (e) { this.emit('error', e); resolve(false) }
    })
  }

  async disconnect() {
    try { if (this._in) this._in.stopPoll() } catch { /* */ }
    try { if (this._interface) await new Promise((r) => this._interface.release(true, () => r())) } catch { /* */ }
    try { if (this._device) this._device.close() } catch { /* */ }
    this._device = this._interface = this._in = this._out = this._last = null
    this.emit('status', { connected: false })
  }
}

export default UsbReader
