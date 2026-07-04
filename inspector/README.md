# AlphaTrack Inspector

A local Electron + React app that shows, live, **what we know about the AlphaTrack's
inputs and outputs** — and, just as importantly, what we *don't* yet know. It's the
visual companion to the headless driver and the tool we use to reverse-engineer the
device's protocol.

![status: building](https://img.shields.io/badge/status-building-blue)

## What it shows
- **Packet Inspector** — the live 12-byte IN packet, each byte labeled and **color-coded
  by confidence**: 🟢 confirmed, 🟠 assumed, ⚪ unknown. Bytes flash when they change.
- **Button Matrix** — bytes 1–5 as a bit grid that lights up as you press buttons
  (bytes 1–5 are the button banks; `REC` = byte 1 bit 0 is confirmed, the rest are TBD).
- **Encoders** — bytes 6–7 as live gauges.
- **Outputs** — drive the device to test the write side: toggle LEDs, write the LCD,
  and move the motorized fader.

The byte-confidence model lives in `src/renderer/src/knowledge.ts` and tracks
[`../docs/PROTOCOL.md`](../docs/PROTOCOL.md) — update them together.

## Run
```bash
cd inspector
npm install          # electron + vite + react + native usb
npm run dev          # dev server with HMR
# or, the built app:
npm run build && npm start
```

> **One USB claim at a time.** The AlphaTrack's interface can be held by only one
> process. Stop the headless driver (`npm start` at the repo root) and the diagnostic
> scripts (`scripts/tap.js`, `scripts/led-test.js`) before running the inspector, or it
> will show "Waiting for device". Press **Rescan** once the device is free.

## Architecture
`AlphaTrack (raw USB) → usb-reader (main process) → IPC (contextBridge) → React UI`.
The main process is hardened per house standards: `contextIsolation: true`,
`nodeIntegration: false`, a `contextBridge` preload, a strict CSP, and unified logging
tee'd to `/tmp/openkb-alphatrack-inspector.log`. See [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Debugging
```bash
tail -f /tmp/openkb-alphatrack-inspector.log   # main + renderer console, one stream
```
