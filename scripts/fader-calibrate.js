#!/usr/bin/env node
// Closed-loop fader-MOTOR calibration, v2. v1 sent each target ONCE and the fader
// pulsed then drifted back to rest before we measured. A motorized fader is a servo:
// the target must be STREAMED continuously to hold. So v2 streams each target for ~1.5s
// (holding it there), reads the fader's own position (byte 6) while held, AND announces
// each encoding loudly + slowly so a human can watch which one actually tracks.
// DON'T touch the fader while it runs.
//
//   node scripts/fader-calibrate.js
//
// Claims the USB device — stop the driver first.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// cmd[0]=0x00 always; cmd[1]=0x02 engages the motor (confirmed audible). pack(t): 8-byte
// OUT packet for target t in 0..1023.
const ENCODINGS = [
  { name: 'b2,b3 = lo,hi 10bit', pack: (t) => [0x00, 0x02, t & 0xff, (t >> 8) & 0x03, 0, 0, 0, 0] },
  { name: 'b2,b3 = hi,lo 10bit', pack: (t) => [0x00, 0x02, (t >> 8) & 0x03, t & 0xff, 0, 0, 0, 0] },
  { name: 'b2 = 8bit (t>>2)',    pack: (t) => [0x00, 0x02, (t >> 2) & 0xff, 0, 0, 0, 0, 0] },
  { name: 'b2,b3 = lo,hi 7bit',  pack: (t) => [0x00, 0x02, t & 0x7f, (t >> 7) & 0x7f, 0, 0, 0, 0] },
];
const STEPS = [{ label: 'BOTTOM', t: 0 }, { label: 'TOP', t: 1023 }, { label: 'MIDDLE', t: 512 }];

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

  let faderPos = null, gotPackets = 0;
  inEp.on('data', (d) => {
    const p = Array.from(d);
    if (p.length >= 12 && !p.every((b) => b === 0)) { faderPos = p[profile.input.fader]; gotPackets++; }
  });
  inEp.on('error', () => { /* ignore transient poll errors */ });
  inEp.startPoll(1, inEp.descriptor.wMaxPacketSize || 64);
  await send([0x00, 0, 0, 0, 0, 0, 0, 0]); await wait(200); // wake nudge

  // Stream a target continuously for `ms`, tracking the range of touch-positions seen in
  // the back half of the hold (with a finger resting on the cap, this = where the motor
  // drove it). Returns {lo, hi, last}.
  const holdAndRead = async (enc, t, ms) => {
    const end = Date.now() + ms;
    let lo = 999, hi = -1;
    while (Date.now() < end) {
      await send(enc.pack(t)); await wait(15);
      if (Date.now() > end - ms / 2 && faderPos !== null) { lo = Math.min(lo, faderPos); hi = Math.max(hi, faderPos); }
    }
    return { lo: hi < 0 ? null : lo, hi: hi < 0 ? null : hi, last: faderPos };
  };

  console.log('\n=== Fader-motor calibration v3 — REST A LIGHT FINGER ON THE FADER CAP ===');
  console.log('Your finger is the sensor: byte6 reports where the motor drags the cap.');
  console.log('WINNER = the encoding where the reported position climbs 0-ish → 255-ish → ~128.\n');

  for (let i = 0; i < ENCODINGS.length; i++) {
    const enc = ENCODINGS[i];
    console.log(`\n############ ENCODING ${i + 1}/${ENCODINGS.length}:  ${enc.name}  ############`);
    console.log('   (watch the fader now...)');
    await wait(1500); // clear gap so movement is attributable to THIS encoding
    for (const s of STEPS) {
      process.stdout.write(`   → holding ${s.label.padEnd(6)} (target ${s.t}) ... `);
      const r = await holdAndRead(enc, s.t, 1800);
      const expect = Math.round((s.t / 1023) * 255);
      console.log(`pos = ${r.last === null ? '—' : r.last}  range[${r.lo}..${r.hi}]  (expect ~${expect})`);
    }
  }
  console.log(`\nDone. (input packets seen: ${gotPackets}) — tell me which ENCODING # tracked correctly.`);
  try { inEp.stopPoll(); } catch { /* */ }
  try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
})().catch((e) => { console.error('calibrate error:', e.message); process.exit(1); });
