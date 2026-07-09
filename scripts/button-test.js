#!/usr/bin/env node
// Button-reliability test under MINIMAL output traffic — the control case for "are the
// track buttons flaky hardware, or just starved by output congestion when Logic is busy?"
// Claims the device, sends only the wake nudge (no LED flood, no motor streaming), polls
// input, and counts each TRACK-arrow PRESS (rising edge). Press each arrow ~10x deliberately
// and see if the counts match. If they do → the contacts are fine; flakiness under Logic is
// output congestion (a software fix). Ctrl-C to quit.
//
//   node scripts/button-test.js
//
// Claims the USB device — stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
  let inEp, outEp;
  for (const ep of iface.endpoints) {
    const t = ep.descriptor.bmAttributes & 0x03;
    if (t !== 2 && t !== 3) continue;
    if (ep.direction === 'in') inEp = ep; else outEp = ep;
  }
  const send = (data) => new Promise((r) => { const b = Buffer.alloc(8); Buffer.from(data).copy(b); outEp.transfer(b, () => r()); });

  let left = 0, right = 0, packets = 0;
  let prev = null;
  inEp.on('data', (d) => {
    const p = Array.from(d);
    if (p.length < 12 || p.every((b) => b === 0)) return;
    packets++;
    if (prev) {
      // LEFT arrow = byte 2, bit 7 (0x80) — part of the 32-bit word. RIGHT = byte 1, bit 0.
      if ((p[2] & 0x80) && !(prev[2] & 0x80)) { left++; console.log(`  ◄ LEFT  press #${left}`); }
      if ((p[1] & 0x01) && !(prev[1] & 0x01)) { right++; console.log(`  ► RIGHT press #${right}`); }
    }
    prev = p;
  });
  inEp.on('error', (e) => console.error('IN error:', e.message));
  inEp.startPoll(1, inEp.descriptor.wMaxPacketSize || 64);
  await send([0x00, 0, 0, 0, 0, 0, 0, 0]); // wake nudge — the ONLY output we send

  console.log('\n=== Track-button reliability (quiet: minimal output) ===');
  console.log('Press ◄ LEFT ~10x, then ► RIGHT ~10x. Watch the counts. Ctrl-C when done.\n');

  const status = setInterval(() => {}, 1 << 30); // keep alive
  process.on('SIGINT', () => {
    clearInterval(status);
    console.log(`\n\nRESULT: LEFT=${left}  RIGHT=${right}  (input packets seen: ${packets})`);
    try { inEp.stopPoll(); } catch { /* */ }
    try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
  });
})().catch((e) => { console.error('button-test error:', e.message); process.exit(1); });
