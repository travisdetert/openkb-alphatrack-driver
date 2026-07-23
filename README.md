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

<p align="center">
  <img src="docs/screenshots/device-reclaimed.png" alt="The real Frontier Design AlphaTrack, its blue LCD lit with &quot;AlphaTrack / reclaimed! :)&quot; by the new driver." width="360">
  <br>
  <sub>The actual hardware — its LCD lit again, driven by this reclamation.</sub>
</p>

> **Status: Usable — a working control surface in Logic Pro.** Verified on hardware: the
> **motorized fader** (in + out), **mute/solo/rec**, **track ◄/► navigation**, **transport**
> (stop/play/rec), and **V-Pots** (assignable via PAN/SEND/EQ/PLUG-IN) all follow the selected
> track; **LEDs + LCD** mirror Logic; buttons register reliably; and the driver **self-heals on
> USB replug**. Full per-control status: [`docs/FUNCTIONALITY.md`](docs/FUNCTIONALITY.md).

## Ways to run it
- **Menu bar app (recommended)** — `cd tray && npm install && npm start`. A macOS menu-bar app
  that **launches and manages the driver**, shows a live status glyph (🟢 device + DAW ok · 🟡 no
  DAW · ⚪ no device · 🔴 driver down), and drops the live **input panel** down when you click it.
  Auto-restarts the driver if it crashes; logs to `/tmp/openkb-alphatrack.log`. This is the
  day-to-day way to run it.
- **Headless driver** — `npm start` at the repo root. The daemon itself (claims USB, bridges to
  the virtual MCU port, serves the dashboard on `:8733`). Run directly for dev/debugging.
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

## Using it in Logic Pro

1. **Start the driver** (`npm start`) — it creates the **"AlphaTrack MCU"** virtual port.
2. In **Logic → Settings → Control Surfaces → Setup**, make sure the surface is installed as a
   **main "Mackie Control"** — *not* an **Extender (XT)**. This is important: an extender has
   channel strips + V-Pots but **no transport/master section**, so play/stop/rec won't work.
   If Logic auto-detected it as an extender: delete that entry, then **New → Install… → Mackie
   Designs → "Mackie Control"**, and set both its In/Out ports to **"AlphaTrack MCU."** This is
   a **one-time** setup — it persists across restarts and USB replugs.
   - *If things behave oddly after many reconnect cycles* (stale phantom devices), reset the
     control-surface prefs: quit Logic, remove `~/Library/Preferences/com.apple.logic.pro.cs`,
     relaunch, and re-add as above.
3. The surface **follows your selected track** — select a track and the fader flies to it, the
   mute/solo/rec LEDs and LCD update, and the encoders/transport act on it.

### Live dashboard
While the driver runs, open **`http://localhost:8733`** (or click the menu-bar icon) for a
**hardware-faithful panel** — the motorized fader shown with both the amber motor-target fill
and a blue *physical-hand* ghost, the V-Pots, LED-lit buttons, and the LCD — beside a
**telemetry column**: per-strip MCU fader values + V-Pot rings, the selected strip, live event
readouts, and the **raw 12-byte input frame** (decode any button live). A `/health` endpoint
feeds the menu-bar status glyph. Design rationale: [ADR-0004](docs/adr/0004-observability-dashboard-and-menu-bar-supervisor.md).

![The live driver dashboard — a hardware-faithful AlphaTrack panel (motor fader with the blue physical-hand ghost + amber motor target, three V-Pots, LED-lit buttons, LCD) beside the telemetry column: per-strip MCU mixer, live event readouts, and the raw 12-byte USB frame.](docs/screenshots/panel.png)

## Quality gates
```bash
npm run check        # eslint + node --check syntax pass
```

## The Inspector app
A local **Electron + React** app (in [`inspector/`](inspector/)) that visualizes the device's
**live** inputs and outputs — the cockpit we use to reverse-engineer the protocol. It shows:
- **Packet Inspector** — the live 12-byte IN packet, each byte color-coded by confidence
  (🟢 confirmed, 🟠 assumed, ⚪ unknown), flashing on change.
- **Button Matrix** — the button bytes as a bit grid that lights up on press.
- **Encoders** — as live gauges.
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
the USB interface, so run them alone — and the driver's live dashboard now covers most of what
`tap.js` did, without stopping the driver):
- `scripts/tap.js` — live protocol tap; prints changed 12-byte frames with the changed byte marked.
- `scripts/button-test.js` — counts button presses under minimal output (registration sanity check).
- `scripts/led-test.js` · `scripts/vegas.js` — exercise the LED/LCD output side.
- `scripts/fader-calibrate.js` · `fader-range.js` · `fader-sweep.js` — how the fader-motor encoding was solved.

## The workbench
Protocol reverse-engineering and hardware verification happen in the sibling repo
**`openkb-usb-midi-analyzer`** — a general USB/MIDI analyzer used to capture and
confirm this device's byte-level protocol. This driver is its first per-device spinout.
Capture-and-port workflow: [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Docs
- [`docs/FUNCTIONALITY.md`](docs/FUNCTIONALITY.md) — per-control status matrix (what works, what's open)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — data flow + diagrams
- [`docs/PROTOCOL.md`](docs/PROTOCOL.md) — capture plan & living protocol reference
- [`docs/adr/`](docs/adr/) — decisions (MCU/virtual-MIDI, Node runtime)
- [`docs/presentation.html`](docs/presentation.html) — the collaboration story: how this device was reclaimed byte-by-byte (the five war stories, the shared panel, the ship gate). Open it in a browser.

## License
MIT
