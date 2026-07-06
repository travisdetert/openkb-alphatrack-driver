#!/usr/bin/env node
// 🎰 VEGAS MODE — a gratuitous AlphaTrack light show. Cycles every LED through chase,
// strobe, sparkle and build-up patterns with animated LCD text, using the real output
// format (LED = [0x00,0x00,id,on], LCD = [0x00,0x01,cell,c0..c3,0]). Ctrl-C to stop.
//
//   node scripts/vegas.js
//
// Claims the USB device, so stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A roughly physical left-to-right / top-to-bottom order for a nice chase.
const ORDER = ['PAN', 'SEND', 'EQ', 'PLUGIN', 'AUTO', 'F1', 'F2', 'F3', 'F4',
  'IN', 'OUT', 'LOOP', 'WINDOW', 'TRACKREC', 'TRACKSOLO', 'TRACKMUTE', 'SHIFT',
  'WRITE', 'READ', 'ANYSOLO', 'RECORD'];

(async () => {
  const { vendorId, productId } = profile.usb;
  const dev = usb.getDeviceList().find(
    (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId
  );
  if (!dev) { console.error('AlphaTrack not found — plugged in? driver still running?'); process.exit(1); }
  dev.open();
  if (!dev.interfaces || dev.interfaces.length === 0) { await new Promise((r) => dev.setConfiguration(1, () => r())); await wait(100); }
  const iface = dev.interfaces[0];
  try { if (iface.isKernelDriverActive && iface.isKernelDriverActive()) iface.detachKernelDriver(); } catch { /* */ }
  iface.claim();
  let outEp;
  for (const ep of iface.endpoints) {
    const t = ep.descriptor.bmAttributes & 0x03;
    if ((t === 2 || t === 3) && ep.direction === 'out') outEp = ep;
  }
  const send = (data) => new Promise((r) => { const b = Buffer.alloc(8); Buffer.from(data).copy(b); outEp.transfer(b, () => r()); });
  const setLight = (id, on) => send([0x00, 0x00, id, on ? 1 : 0]);
  const setByName = (name, on) => setLight(profile.lights[name], on);
  const cell = (c, s) => { s = (String(s) + '    ').slice(0, 4); return send([0x00, 0x01, c, s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3), 0]); };
  const line = async (row, str) => { const s = (String(str) + '                ').slice(0, 16); const base = row ? 4 : 0; for (let i = 0; i < 4; i++) await cell(base + i, s.slice(i * 4, i * 4 + 4)); };
  const allOff = async () => { for (const n of Object.keys(profile.lights)) await setLight(profile.lights[n], false); };
  const fullBlocks = async (row) => { const base = row ? 4 : 0; for (let i = 0; i < 4; i++) await cell(base + i, '\x07\x07\x07\x07'); };

  let running = true;
  const stop = async () => { running = false; await allOff(); await line(0, ''); await line(1, ''); try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); } };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);

  await allOff();
  console.log('🎰 VEGAS MODE — Ctrl-C to stop');

  // --- patterns ---
  const chase = async () => {
    await line(0, '  >>> VEGAS >>> '); await line(1, ' AlphaTrack LIVE');
    for (let pass = 0; pass < 3 && running; pass++) {
      for (const n of ORDER) { if (!running) return; await setByName(n, true); await wait(45); await setByName(n, false); }
      for (let i = ORDER.length - 1; i >= 0 && running; i--) { await setByName(ORDER[i], true); await wait(45); await setByName(ORDER[i], false); }
    }
  };
  const strobe = async () => {
    for (let i = 0; i < 8 && running; i++) {
      for (const n of Object.keys(profile.lights)) await setLight(profile.lights[n], true);
      await fullBlocks(0); await fullBlocks(1); await wait(90);
      await allOff(); await line(0, ''); await line(1, ''); await wait(90);
    }
  };
  const sparkle = async () => {
    await line(0, '  * * JACKPOT'); await line(1, '  * * $$$ * *');
    const ids = Object.values(profile.lights);
    const t0 = Date.now();
    while (running && Date.now() - t0 < 3500) {
      const id = ids[Math.floor(Math.random() * ids.length)];
      await setLight(id, true); await wait(35);
      await setLight(ids[Math.floor(Math.random() * ids.length)], false); await wait(20);
    }
    await allOff();
  };
  const buildUp = async () => {
    await line(0, '   L O A D I N G'); await line(1, '');
    for (let i = 0; i < ORDER.length && running; i++) { await setByName(ORDER[i], true); await wait(55); }
    await wait(300);
    for (let i = ORDER.length - 1; i >= 0 && running; i--) { await setByName(ORDER[i], false); await wait(40); }
  };

  while (running) {
    await chase(); if (!running) break;
    await strobe(); if (!running) break;
    await sparkle(); if (!running) break;
    await buildUp();
  }
  await stop();
})().catch((e) => { console.error('vegas error:', e.message); process.exit(1); });
