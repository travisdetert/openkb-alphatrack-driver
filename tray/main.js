// macOS menu-bar app for the AlphaTrack driver. It LAUNCHES and manages the headless driver
// (child process), shows a status glyph in the menu bar (from the driver's /health), and drops
// the live input panel (the driver's :8733 dashboard) down under the icon on click. Menu-bar
// only — no dock icon, no USB claim (the driver owns USB; this just supervises + displays).

const { app, Tray, BrowserWindow, Menu, nativeImage, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const ROOT = path.join(__dirname, '..');            // the driver project root
const DRIVER = path.join(ROOT, 'src', 'index.js');
const DASH = 'http://localhost:8733';
const LOG = '/tmp/openkb-alphatrack.log';           // unified tail-able log (house standard)

let tray, win, driver;
let health = { device: false, logic: false, inRate: 0, fbRate: 0, uptime: 0 };
let driverAlive = false;

// --- driver child process ---------------------------------------------------
function startDriver() {
  if (driver) return;
  const out = fs.createWriteStream(LOG, { flags: 'a' });
  out.write(`\n=== driver launched by tray ${new Date().toISOString()} ===\n`);
  // Use the system node so the native usb/@julusian/midi modules (built for the project's
  // Node) load correctly — NOT Electron's node.
  driver = spawn('node', [DRIVER, '--verbose'], { cwd: ROOT, env: process.env });
  driverAlive = true;
  const tee = (chunk) => { try { out.write(chunk); } catch { /* */ } process.stdout.write(chunk); };
  driver.stdout.on('data', tee);
  driver.stderr.on('data', tee);
  driver.on('exit', () => {
    driverAlive = false; driver = null; updateTray();
    if (!app.isQuitting) setTimeout(startDriver, 1500); // self-restart unless we're quitting
  });
  driver.on('error', () => { driverAlive = false; driver = null; updateTray(); });
}
function stopDriver() {
  if (!driver) return;
  const d = driver; driver = null; driverAlive = false;
  try { d.kill('SIGTERM'); } catch { /* */ }
}

// --- health polling ---------------------------------------------------------
function pollHealth() {
  const req = http.get(`${DASH}/health`, (res) => {
    let b = ''; res.on('data', (d) => (b += d));
    res.on('end', () => { try { health = JSON.parse(b); } catch { /* */ } updateTray(); });
  });
  req.on('error', () => { health = { device: false, logic: false, inRate: 0, fbRate: 0, uptime: 0 }; updateTray(); });
  req.setTimeout(800, () => req.destroy());
}

// --- tray glyph + tooltip ---------------------------------------------------
function glyph() {
  if (!driverAlive) return '🔴';           // driver process down
  if (!health.device) return '⚪';         // driver up, no AlphaTrack
  if (!health.logic) return '🟡';          // device ok, no DAW
  return '🟢';                             // all good
}
function updateTray() {
  if (!tray) return;
  tray.setTitle(` ${glyph()}`);
  tray.setToolTip(
    `AlphaTrack — driver ${driverAlive ? 'up' : 'down'}, device ${health.device ? '✓' : '✗'}, ` +
    `Logic ${health.logic ? '✓' : '✗'}  (in ${health.inRate}/s, fb ${health.fbRate}/s)`
  );
}

// --- dropdown window --------------------------------------------------------
function createWindow() {
  win = new BrowserWindow({
    width: 920, height: 700, show: false, frame: false, resizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.loadURL(DASH);
  win.on('blur', () => { if (!win.webContents.isDevToolsOpened()) win.hide(); });
}
function toggleWindow() {
  if (!win) return;
  if (win.isVisible()) return win.hide();
  const tb = tray.getBounds();
  const wb = win.getBounds();
  const x = Math.round(tb.x + tb.width / 2 - wb.width / 2);
  const y = Math.round(tb.y + tb.height + 4);
  win.setPosition(Math.max(0, x), y, false);
  win.webContents.reload(); // always render the current dashboard (survives driver restarts + UI updates)
  win.show();
  win.focus();
}
function contextMenu() {
  return Menu.buildFromTemplate([
    { label: 'Open input panel', click: toggleWindow },
    { label: 'Open in browser', click: () => shell.openExternal(DASH) },
    { type: 'separator' },
    { label: 'Restart driver', click: () => { stopDriver(); setTimeout(startDriver, 600); } },
    { label: 'Reveal log', click: () => shell.showItemInFolder(LOG) },
    { type: 'separator' },
    { label: 'Quit AlphaTrack', click: () => app.quit() },
  ]);
}

app.whenReady().then(() => {
  if (app.dock) app.dock.hide(); // menu-bar only
  startDriver();
  createWindow();
  tray = new Tray(nativeImage.createEmpty()); // title-only tray (emoji glyph)
  tray.on('click', toggleWindow);
  tray.on('right-click', () => tray.popUpContextMenu(contextMenu()));
  updateTray();
  setInterval(pollHealth, 1000);
  setTimeout(pollHealth, 1500);
});

app.on('before-quit', () => { app.isQuitting = true; stopDriver(); });
app.on('window-all-closed', (e) => e.preventDefault()); // stay alive in the menu bar
