#!/usr/bin/env node
// Systematic 2-byte probe for the fader's TOP HALF. byte2 = 0x7f (127) reaches half and
// nothing we've split into byte3 gets past it. So test candidates directly: does an 8-bit
// byte2 work after all? does a specific byte3 bit extend the range? Each candidate resets
// to bottom, then holds [0x00, 0x02, b2, b3] for 2.5s. WATCH and note which NUMBERS reach
// past half / to the TOP.
//
//   node scripts/fader-range.js
//
// Claims the USB device — stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const CANDS = [
  { n: 1, b2: 0x7f, b3: 0x00 }, // reference — expected HALF
  { n: 2, b2: 0xff, b3: 0x00 }, // 8-bit byte2 (maybe byte2 isn't 7-bit-limited after all)
  { n: 3, b2: 0x7f, b3: 0x01 }, // 7+1 (already looked like half — reconfirm)
  { n: 4, b2: 0x7f, b3: 0x40 }, // high bit of byte3
  { n: 5, b2: 0x00, b3: 0x7f }, // position entirely in byte3?
  { n: 6, b2: 0xff, b3: 0x7f }, // everything maxed
];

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
  const hold = async (b2, b3, ms) => { const end = Date.now() + ms; while (Date.now() < end) { await send([0x00, 0x02, b2, b3]); await wait(15); } };

  console.log('\n=== Fader top-half probe — note which CANDIDATE #s reach past half / TOP ===\n');
  for (const c of CANDS) {
    await hold(0x00, 0x00, 500); // reset toward bottom
    console.log(`>>> CANDIDATE ${c.n}:  [b2=0x${c.b2.toString(16)}, b3=0x${c.b3.toString(16)}]  — holding 2.5s`);
    await hold(c.b2, c.b3, 2500);
  }
  console.log('\nDone. Which candidate #s went ABOVE half? Which reached the TOP?');
  try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
})().catch((e) => { console.error('probe error:', e.message); process.exit(1); });
