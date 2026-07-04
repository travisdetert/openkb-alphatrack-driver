# openkb-alphatrack-driver

A **local-first userspace driver** that reclaims the discontinued **Frontier Design
AlphaTrack** DAW control surface. The vendor abandoned it and its driver no longer runs
on modern macOS, so the hardware — a lovely motorized touch fader, three encoders, LCD,
and buttons — became a paperweight. This driver claims the device's raw USB link and
re-exposes it as a standard **Mackie Control (MCU)** surface on a **virtual MIDI port**,
so any modern DAW can use it again.

**No cloud. No telemetry. No accounts.** It talks only to your device and your local DAW.
See [`SECURITY.md`](SECURITY.md) for the doctrine promises and [`PROJECT.md`](PROJECT.md)
for the charter and definition of done.

> **Status: Building — device is live.** The AlphaTrack now streams input: it stays silent
> until it receives a full init sequence, and a STATUS request after the wake packet is the
> trigger — that fix was the bug behind "no input events." Buttons, encoders, and the output
> side (LEDs, LCD, fader motor) are verified against hardware; the "AlphaTrack MCU" virtual
> port is created and confirmed visible to other MIDI clients. Still pending: identifying the
> fader byte(s) and a real-DAW round-trip. See [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Two surfaces
There are two ways to run against the device:
- **Headless driver** — `npm start` at the repo root. The daemon that claims USB and bridges
  the device to the virtual MCU port. This is the shippable product.
- **Inspector app** — a visual Electron + React companion in [`inspector/`](inspector/) for
  reverse-engineering and testing (see below).

> **One USB claim at a time.** Only one process can hold the AlphaTrack's raw interface, so the
> driver, the inspector, and the diagnostic scripts **cannot read the device simultaneously** —
> stop one before starting another.

## How it works
`AlphaTrack (raw USB) → usb-source → bridge → midi-sink → virtual MIDI → your DAW`, with
DAW feedback (fader motor, LEDs, LCD) flowing back the other way. Full picture and
diagrams in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Requirements
- Node.js 18+
- macOS (v1 target — uses CoreMIDI virtual ports) or Linux (ALSA)
- A Frontier Design AlphaTrack (VID `0x165b` / PID `0xfad1`)

## Run from a fresh checkout
```bash
npm install          # builds native usb + @julusian/midi
npm start            # run the driver
npm run dev          # run with verbose event logging
```

## Quality gates
```bash
npm run check        # eslint + node --check syntax pass
```

## The Inspector app
A local **Electron + React** app (in [`inspector/`](inspector/)) that visualizes the device's
**live** inputs and outputs — the cockpit we use to reverse-engineer the protocol. It shows:
- **Packet Inspector** — the live 12-byte IN packet, each byte color-coded by confidence
  (🟢 confirmed, 🟠 assumed, ⚪ unknown), flashing on change.
- **Button Matrix** — bytes 1–5 as a bit grid that lights up on press (`REC` = byte 1 bit 0 confirmed).
- **Encoders** — bytes 6–7 as live gauges.
- **Outputs** — drive LEDs, the LCD, and the fader motor to test the write side.

It's hardened per house standards: `contextIsolation: true`, `nodeIntegration: false`, a
`contextBridge` preload, a strict CSP, and unified logging tee'd to
`/tmp/openkb-alphatrack-inspector.log`. It reuses a self-contained USB reader
(`inspector/src/main/usb-reader.js`) that mirrors the driver's device layer.

```bash
cd inspector
npm install
npm run dev                    # dev server with HMR
# or the built app:
npm run build && npm start
```
Remember the single-USB-claim caveat above — stop the headless driver and the scripts first.

## Diagnostic scripts
Self-paced dev tools in [`scripts/`](scripts/), used for reverse-engineering (they also claim
the USB interface, so run them alone):
- `scripts/tap.js` — live protocol tap; prints changed 12-byte frames with the changed byte marked.
- `scripts/led-test.js` — walks each LED and writes the LCD to map the output side.

## The workbench
Protocol reverse-engineering and hardware verification happen in the sibling repo
**`openkb-alphatrack-controller`** — a general USB/MIDI analyzer used to capture and
confirm this device's byte-level protocol. This driver is its first per-device spinout.
Capture-and-port workflow: [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Docs
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — data flow + diagrams
- [`docs/PROTOCOL.md`](docs/PROTOCOL.md) — capture plan & living protocol reference
- [`docs/adr/`](docs/adr/) — decisions (MCU/virtual-MIDI, Node runtime)

## License
MIT
