#!/usr/bin/env node
// LED walker — lights each LightID one at a time (name shown on the LCD too) using the
// REAL output format (cmd = [0x00, 0x00, lightId, on]). Watch which physical LED comes on
// for each name so we can confirm control and map LightID -> physical light.
//
//   node scripts/led-test.js
//
// Diagnostic only. Claims the USB device, so stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const setLight = (id, on) => send([0x00, 0x00, id, on ? 0x01 : 0x00]);
  const lcdCell = (cell, s) => { s = (String(s) + '    ').slice(0, 4); return send([0x00, 0x01, cell, s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3), 0]); };

  const names = Object.keys(profile.lights);
  for (const n of names) await setLight(profile.lights[n], false); // clear
  await lcdCell(0, 'LED '); await lcdCell(1, 'test');

  console.log('Walking LEDs — note which physical light turns on for each name:\n');
  for (const name of names) {
    const id = profile.lights[name];
    console.log(`  lighting: ${name.padEnd(10)} (id ${id})`);
    await lcdCell(0, name.slice(0, 4)); await lcdCell(1, name.slice(4, 8) || '    ');
    await setLight(id, true);
    await wait(1100);
    await setLight(id, false);
  }
  await lcdCell(0, 'done'); await lcdCell(1, '    ');
  console.log('\nDone. Which names lit the wrong light (or none)?');
  try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
})().catch((e) => { console.error('led-test error:', e.message); process.exit(1); });
