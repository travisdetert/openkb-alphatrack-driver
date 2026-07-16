#!/usr/bin/env node
// Entry point for the headless AlphaTrack → Mackie Control driver.
// Loads the declarative device profile, opens the virtual MIDI sink, claims the USB
// source, wires the bridge, and runs until interrupted. Local-only: no network.

const profile = require('./profiles/alphatrack');
const UsbSource = require('./transports/usb-source');
const MidiSink = require('./transports/midi-sink');
const Bridge = require('./bridge');
const { createDashboard } = require('./dashboard');

const DASHBOARD_PORT = 8733;

const verbose = process.argv.includes('--verbose') || process.argv.includes('--dev');
const log = (...a) => console.log(new Date().toISOString(), ...a);
const vlog = (...a) => { if (verbose) log(...a); };

async function main() {
  log(`openkb-alphatrack-driver starting — target: ${profile.name}`);

  const source = new UsbSource(profile);
  const sink = new MidiSink(profile);
  const dashboard = createDashboard(DASHBOARD_PORT, log);
  const bridge = new Bridge({ source, sink, profile, dashboard });
  // Panel buttons → device actions. Vegas Mode = a gratuitous on-device LED/LCD light show.
  dashboard.onCommand((name) => { if (name === 'vegas') bridge.runVegas().catch(() => {}); });

  source.on('error', (e) => log('[usb] error:', e.message));
  source.on('disconnected', (why) => log(`[usb] device lost (${why}) — self-healing, waiting for replug…`));
  source.on('reconnected', () => log('[usb] device reconnected — resumed'));
  sink.on('error', (e) => log('[midi] error:', e.message));
  if (verbose) {
    for (const ev of ['fader', 'touch', 'encoder', 'button']) {
      source.on(ev, (d) => vlog(`[usb] ${ev}`, d));
    }
    sink.on('feedback', (fb) => vlog('[midi] feedback', fb));
  }

  await sink.open();
  await source.connect();
  bridge.start();
  log(`ready — DAW should now see a "${MidiSink.PORT_NAME}" control surface`);

  const shutdown = async (sig) => {
    log(`received ${sig}, shutting down`);
    try { await source.disconnect(); } catch (e) { log('disconnect error:', e.message); }
    try { await sink.close(); } catch (e) { log('midi close error:', e.message); }
    try { bridge.stop(); dashboard.close(); } catch (e) { log('dashboard close error:', e.message); }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((e) => {
  log('fatal:', e.message);
  process.exitCode = 1;
});
