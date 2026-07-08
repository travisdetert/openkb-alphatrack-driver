#!/usr/bin/env node
// Fader-motor confirmation sweep. Uses the WINNING encoding found by fader-calibrate.js:
// cmd = [0x00, 0x02, target & 0x7f, (target >> 7) & 0x7f, ...] — a 10-bit target split
// 7-bit-clean across two bytes (MIDI-style). Streams a smooth glide bottom↔top so you can
// watch the motor track. Hands off; just watch it. Ctrl-C to stop.
//
//   node scripts/fader-sweep.js
//
// Claims the USB device — stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const pack = (t) => [0x00, 0x02, t & 0x7f, (t >> 7) & 0x7f, 0, 0, 0, 0]; // 10-bit, 7-bit-clean

(async () => {
  const { vendorId, productId } = profile.usb;
  const dev = usb.getDeviceList().find(
    (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId);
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
  await send([0x00, 0, 0, 0, 0, 0, 0, 0]); await wait(150);

  console.log('\nSmooth glide with the winning 7-bit encoding — watch the fader travel.');
  console.log('bottom → top → bottom, three times. Ctrl-C to stop.\n');
  const max = profile.fader.max; // 1023
  const cycleMs = 2600;
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const dir of [[0, max], [max, 0]]) {
      const [from, to] = dir;
      const start = Date.now();
      let e;
      while ((e = Date.now() - start) < cycleMs) {
        const k = e / cycleMs;                       // 0..1
        const target = Math.round(from + (to - from) * k);
        await send(pack(target));
        await wait(12);
      }
      await send(pack(to)); await wait(120);         // settle at the end
      console.log(`  swept ${from === 0 ? 'BOTTOM→TOP' : 'TOP→BOTTOM'}`);
    }
  }
  console.log('\nDone. Did it glide smoothly end to end?');
  try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
})().catch((e) => { console.error('sweep error:', e.message); process.exit(1); });
