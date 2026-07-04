import { contextBridge, ipcRenderer } from 'electron'

// Hardened bridge: the renderer gets no Node access, only this fixed API.
contextBridge.exposeInMainWorld('alphatrack', {
  onRaw: (cb) => { const h = (_e, frame) => cb(frame); ipcRenderer.on('device:raw', h); return () => ipcRenderer.removeListener('device:raw', h) },
  onStatus: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('device:status', h); return () => ipcRenderer.removeListener('device:status', h) },
  rescan: () => ipcRenderer.invoke('device:rescan'),
  setLeds: (m1, m2) => ipcRenderer.invoke('device:setLeds', m1, m2),
  writeLcd: (line, pos, text) => ipcRenderer.invoke('device:writeLcd', line, pos, text),
  clearLcd: () => ipcRenderer.invoke('device:clearLcd'),
  setFader: (pos) => ipcRenderer.invoke('device:setFader', pos),
})
