export interface RawFrame {
  bytes: number[]
  changed: number[]
}
export interface DeviceStatus {
  connected: boolean
  error?: string
}

declare global {
  interface Window {
    alphatrack: {
      onRaw(cb: (frame: RawFrame) => void): () => void
      onStatus(cb: (status: DeviceStatus) => void): () => void
      rescan(): Promise<void>
      setLeds(mask1: number, mask2: number): Promise<void>
      writeLcd(line: number, pos: number, text: string): Promise<void>
      clearLcd(): Promise<void>
      setFader(pos: number): Promise<void>
    }
  }
}
