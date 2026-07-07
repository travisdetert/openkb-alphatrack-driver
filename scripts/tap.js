#!/usr/bin/env node
// Live protocol tap — a self-paced reverse-engineering aid. Claims the AlphaTrack,
// runs the full init, then prints every CHANGED 12-byte input frame with the changed
// byte positions marked, plus a best-guess decode. Move ONE control at a time and watch
// which byte(s) move. Ctrl-C to quit.
//
//   node scripts/tap.js
//
// Nothing here is part of the driver runtime; it's a workbench-style diagnostic.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const { vendorId, productId } = profile.usb;
  const dev = usb.getDeviceList().find(
    (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId
  );
  if (!dev) { console.error('AlphaTrack not found — is it plugged in / is the driver already running?'); process.exit(1); }

  dev.open();
  if (!dev.interfaces || dev.interfaces.length === 0) { await new Promise((r) => dev.setConfiguration(1, () => r())); await wait(100); }
  const iface = dev.interfaces[0];
  try { if (iface.isKernelDriverActive && iface.isKernelDriverActive()) iface.detachKernelDriver(); } catch { /* ignore */ }
  iface.claim();

  let inEp, outEp;
  for (const ep of iface.endpoints) {
    const t = ep.descriptor.bmAttributes & 0x03;
    if (t !== 2 && t !== 3) continue;
    if (ep.direction === 'in') inEp = ep; else outEp = ep;
  }
  const send = (data) => new Promise((r) => { const b = Buffer.alloc(8); Buffer.from(data).copy(b); outEp.transfer(b, () => r()); });
  await send([0x00, 0, 0, 0, 0, 0, 0, 0]); await wait(100); // wake nudge (streaming starts from the poll)

  let prev = null;
  inEp.on('data', (d) => {
    const p = Array.from(d).slice(0, 12);
    if (p.every((b) => b === 0)) return;
    if (prev && p.every((b, i) => b === prev[i])) return;

    const marks = p.map((b, i) => (prev && b !== prev[i]) ? '^^' : '  ');
    const hex = p.map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const fader10 = (p[4] | (p[5] << 8)) & 0x3ff;
    console.log(hex);
    console.log(marks.join(' ') + `   fader(4,5)=${fader10}  b6=${p[6]}  b7=${p[7]}  btn=[${p[1].toString(16)},${p[2].toString(16)},${p[3].toString(16)}]`);
    prev = p;
  });
  inEp.on('error', (e) => console.error('IN error:', e.message));
  inEp.startPoll(1, inEp.descriptor.wMaxPacketSize || 64);

  console.log('byte idx:  0  1  2  3  4  5  6  7  8  9 10 11');
  console.log('Tapping. Move ONE control at a time (fader, each encoder, touch strip, a button). Ctrl-C to quit.\n');

  const cleanup = () => { try { inEp.stopPoll(); } catch { /* */ } try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); } };
  process.on('SIGINT', cleanup);
})().catch((e) => { console.error('tap error:', e.message); process.exit(1); });
