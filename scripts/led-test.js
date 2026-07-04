#!/usr/bin/env node
// Self-paced OUTPUT test — walks each AlphaTrack LED one at a time (printing the name
// we THINK it is) and writes the LCD, so we can map light-bit -> physical light and
// confirm the display. Watch the device; tell me where the printed name and the light
// that actually lit disagree.
//
//   node scripts/led-test.js
//
// Diagnostic only — not part of the driver runtime.

const path = require('path');
const usb = require('usb');
const profile = require(path.join(__dirname, '..', 'src', 'profiles', 'alphatrack'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Candidate LED names by mask byte (from the workbench; this test verifies them).
const MASK1 = [['REC', 0x01], ['SOLO', 0x02], ['MUTE', 0x04], ['SELECT', 0x08], ['PAN', 0x10], ['SEND', 0x20], ['EQ', 0x40], ['PLUGIN', 0x80]];
const MASK2 = [['AUTO', 0x01], ['TOUCH', 0x02], ['READ', 0x04], ['WRITE', 0x08], ['TRIM', 0x10], ['LATCH', 0x20]];

(async () => {
  const { vendorId, productId } = profile.usb;
  const dev = usb.getDeviceList().find(
    (d) => d.deviceDescriptor.idVendor === vendorId && d.deviceDescriptor.idProduct === productId
  );
  if (!dev) { console.error('AlphaTrack not found — plugged in? driver not already running?'); process.exit(1); }

  dev.open();
  if (!dev.interfaces || dev.interfaces.length === 0) { await new Promise((r) => dev.setConfiguration(1, () => r())); await wait(100); }
  const iface = dev.interfaces[0];
  try { if (iface.isKernelDriverActive && iface.isKernelDriverActive()) iface.detachKernelDriver(); } catch { /* ignore */ }
  iface.claim();
  let outEp;
  for (const ep of iface.endpoints) {
    const t = ep.descriptor.bmAttributes & 0x03;
    if ((t === 2 || t === 3) && ep.direction === 'out') outEp = ep;
  }
  const send = (data) => new Promise((r) => { const b = Buffer.alloc(8); Buffer.from(data).copy(b); outEp.transfer(b, () => r()); });

  for (const step of profile.initSequence) { await send(step.data); await wait(step.delay || 50); }

  const { LED, LCD_TEXT, LCD_CLEAR } = profile.output;
  const setLeds = (m1, m2 = 0) => send([LED, m1, m2, 0, 0, 0, 0, 0]);

  console.log('\n=== LCD test ===');
  await send([LCD_CLEAR, 0, 0, 0, 0, 0, 0, 0]); await wait(200);
  await send([LCD_TEXT, 0x00, 0x00, 0x48, 0x45, 0x4c, 0x4c, 0x4f]); // "HELLO" line1 pos0
  await send([LCD_TEXT, 0x01, 0x00, 0x57, 0x4f, 0x52, 0x4c, 0x44]); // "WORLD" line2 pos0
  console.log('LCD should now read:  line1 "HELLO"   line2 "WORLD"  (tell me what it actually shows)');
  await wait(2500);

  console.log('\n=== LED walk (byte 1) — watch which light matches each name ===');
  for (const [name, bit] of MASK1) {
    console.log(`  lighting: ${name.padEnd(7)} (0x${bit.toString(16)})`);
    await setLeds(bit, 0); await wait(1200);
  }
  console.log('\n=== LED walk (byte 2) ===');
  for (const [name, bit] of MASK2) {
    console.log(`  lighting: ${name.padEnd(7)} (0x${bit.toString(16)})`);
    await setLeds(0, bit); await wait(1200);
  }

  console.log('\n=== all on, then all off ===');
  await setLeds(0xff, 0xff); await wait(1200);
  await setLeds(0x00, 0x00);
  await send([LCD_CLEAR, 0, 0, 0, 0, 0, 0, 0]);

  console.log('\nDone. Tell me: did the LCD show the text? which light lit for each name (any mismatches)?');
  try { iface.release(true, () => { dev.close(); process.exit(0); }); } catch { process.exit(0); }
})().catch((e) => { console.error('led-test error:', e.message); process.exit(1); });
