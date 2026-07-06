#!/usr/bin/env node
// Fader-motor probe — the raw motor-drive command is undocumented, so we brute-force it.
// For each candidate command byte cmd[1] and position byte-order, it announces the combo,
// pauses, then sweeps the fader top↔bottom twice. WATCH THE FADER *and* the terminal:
// when the fader moves, read the "NOW TESTING" line that's on screen.
//
//   node scripts/fader-probe.js
//
// Claims the USB device — stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const CANDIDATES = [0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x10, 0x40, 0x50, 0x60];
// Position byte-orders to try (1023 = top, 0 = bottom).
const ENCODINGS = [
  { name: 'low,high', top: [0xff, 0x03], bot: [0x00, 0x00] },
  { name: 'high,low', top: [0x03, 0xff], bot: [0x00, 0x00] },
];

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

  console.log('\nWatch the FADER and this terminal. When the fader MOVES, note the line below it.\n');
  for (const c of CANDIDATES) {
    for (const e of ENCODINGS) {
      console.log(`\n===================================================`);
      console.log(`  NOW TESTING:  cmd[1]=0x${c.toString(16).padStart(2, '0')}   position=${e.name}`);
      console.log(`===================================================`);
      await wait(1200); // clear gap so any movement is attributable to THIS combo
      for (let rep = 0; rep < 2; rep++) {
        await send([0x00, c, ...e.top]); await wait(750);
        await send([0x00, c, ...e.bot]); await wait(750);
      }
    }
  }
  console.log('\nDone. Which "cmd[1]=0x.. position=.." was on screen when the fader moved?');
  try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
})().catch((e) => { console.error('fader-probe error:', e.message); process.exit(1); });
