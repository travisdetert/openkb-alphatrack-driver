import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'path'
import fs from 'fs'
import os from 'os'
import UsbReader from './usb-reader'
import profile from './device-profile'

// --- unified logging: tee to a tail-able file + forward renderer console ---
const LOG_FILE = process.platform === 'win32'
  ? path.join(os.tmpdir(), 'openkb-alphatrack-inspector.log')
  : '/tmp/openkb-alphatrack-inspector.log'
try {
  const stream = fs.createWriteStream(LOG_FILE, { flags: 'a' })
  const tee = (orig) => (chunk, ...a) => { try { stream.write(chunk) } catch { /* */ } return orig(chunk, ...a) }
  process.stdout.write = tee(process.stdout.write.bind(process.stdout))
  process.stderr.write = tee(process.stderr.write.bind(process.stderr))
  console.log(`\n=== alphatrack-inspector started ${new Date().toISOString()} — log ${LOG_FILE} ===`)
} catch (e) { console.error('log init failed:', e.message) }

let win = null
let reader = null

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 860,
    show: false,
    backgroundColor: '#0e1116',
    title: 'AlphaTrack Inspector',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  })

  win.webContents.on('console-message', (...a) => {
    let level, message, line, sourceId
    if (a.length === 1 && a[0] && typeof a[0] === 'object') { ({ level, message, lineNumber: line, sourceId } = a[0]) }
    else { [, level, message, line, sourceId] = a }
    const isErr = level === 3 || level === 'error'
    const isWarn = level === 2 || level === 'warning'
    console.log(`${isErr ? '[renderer error]' : isWarn ? '[renderer warn]' : '[renderer]'} ${message} (${sourceId || '?'}:${line || 0})`)
  })

  win.once('ready-to-show', () => win.show())
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) win.loadURL(devUrl)
  else win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

function send(channel, payload) { if (win && !win.isDestroyed()) win.webContents.send(channel, payload) }

async function startReader() {
  if (reader) { try { await reader.disconnect() } catch { /* */ } reader = null }
  reader = new UsbReader(profile)
  reader.on('raw', (frame) => send('device:raw', frame))
  reader.on('status', (s) => send('device:status', s))
  reader.on('error', (e) => { console.error('[usb]', e.message); send('device:status', { connected: false, error: e.message }) })
  try {
    await reader.connect()
    console.log('reader connected')
  } catch (e) {
    console.error('connect failed:', e.message)
    send('device:status', { connected: false, error: e.message })
  }
}

// --- IPC from renderer ---
ipcMain.handle('device:rescan', () => startReader())
ipcMain.handle('device:setLeds', (_e, m1, m2) => reader && reader.setLeds(m1, m2))
ipcMain.handle('device:writeLcd', (_e, line, pos, text) => reader && reader.writeLcd(line, pos, text))
ipcMain.handle('device:clearLcd', () => reader && reader.clearLcd())
ipcMain.handle('device:setFader', (_e, pos) => reader && reader.setFader(pos))

app.whenReady().then(() => {
  createWindow()
  win.webContents.once('did-finish-load', () => startReader())
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

app.on('window-all-closed', async () => {
  if (reader) { try { await reader.disconnect() } catch { /* */ } }
  if (process.platform !== 'darwin') app.quit()
})
