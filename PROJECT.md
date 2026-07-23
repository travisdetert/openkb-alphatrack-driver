<!--
  PROJECT.md — the project charter.
  Status values: Idea · Building · Usable · Done · Parked
-->
# openkb-alphatrack-driver — Charter

**Status:** Done
**Updated:** 2026-07-23
<!-- Full per-control status: docs/FUNCTIONALITY.md -->


## Goal
Recover the full capability of the discontinued **Frontier Design AlphaTrack** —
its motorized touch-sensitive fader, three encoders, buttons, LCD strip, and LEDs —
over its raw USB link, and hand it back to the owner as a **Mackie Control (MCU)**
surface on a **virtual MIDI port**, so the hardware stays useful in any modern DAW
indefinitely. **Local-first, no cloud, no telemetry.** The vendor discontinued the
AlphaTrack and its driver no longer runs on current macOS (Apple Silicon / modern
macOS), which turned working hardware into a paperweight; this driver undoes that.

## Definition of Done
v1 is done when all of these are true.
- [x] Reliably finds and claims the AlphaTrack raw USB interface (VID 0x165b / PID 0xfad1) — verified live 2026-07-03
- [x] Reads **all inputs** — fader position + touch, all 3 encoders, every button — and
      emits correct MCU messages *(fader = byte 6, **every button**, and the **3 encoders → V-Pots**
      all decode + map to MCU — DONE & verified in Logic. Fader touch drives motor release; encoder
      touch is decoded but currently unused — see `docs/FUNCTIONALITY.md`)*
- [x] Drives **all outputs** from DAW feedback — fader motor, LEDs, and LCD strip text
      *(all three verified on hardware from Logic: LEDs ✓, LCD scribble ✓, and the motorized fader ✓
      — 8-bit position, follows Logic across FULL travel, smooth, with streamed-hold + touch release)*
- [x] Exposes a **virtual MIDI port** — "AlphaTrack MCU", and **Logic recognizes it as a Mackie
      Control** (full MCU handshake) — verified
- [x] Round-trip verified in Logic — AlphaTrack fader → Logic; Logic mute/solo/rec → AlphaTrack LEDs;
      LCD mirrors the scribble strip; track selection follows *(the motorized-fader half awaits the servo)*
- [x] Runs headless as a background daemon; local-first, **zero telemetry** (SECURITY.md)
- [x] Runs/builds from a fresh checkout (README documents how) — `npm install` clean (0 vulns)
- [x] Lint clean + syntax/type-check passes (`npm run check`)
- [x] Security pass run; findings fixed or accepted (SECURITY.md)
- [x] Notable decisions recorded (`docs/adr/` — 3 ADRs) and data flow diagrammed (`docs/ARCHITECTURE.md`)

## Now / Next
- **v1 DONE (2026-07-23):** every Definition-of-Done item is met and verified on hardware — **a
  working control surface in Logic Pro**, control-by-control. Fader (in+out), mute/solo/rec, track
  ◄/► navigation, transport (stop/play/rec), and V-Pots (assignable via PAN/SEND/EQ/PLUG-IN) all
  follow the **selected track**; motor/LEDs/LCD mirror Logic; buttons register reliably; the driver
  **self-heals on USB replug**. Full per-control status in `docs/FUNCTIONALITY.md`; Logic
  main-vs-extender setup in the README. Shipped to a private git remote after a clean ship-check +
  security pass. **Parked here as done-for-now**; the items below are optional post-v1 polish.
- ✅ **DONE this stretch:** fader-motor encoding (8-bit); follow-selection coherence (input+feedback
  on the same track); REC-arm blink debounce; track navigation (right arrow = `TRACKRIGHT`, reliable);
  the **poll fix** — continuous 8-transfer polling; every "flaky/worn button" was a fast press dropped
  by the old 1-transfer poll, **not** hardware; V-Pots + transport (Logic master section, via a clean
  handshake + installing as a **main** Mackie Control); mode-aware LCD (encoder params); FLIP/LOOP +
  F1–F4/SHIFT confirmed; USB auto-reconnect; **observability layer** — live HTTP+SSE dashboard with a
  hardware-faithful panel + raw bytestream, `/health` cadence, and a **menu-bar app** that supervises
  the driver (see [ADR-0004](docs/adr/0004-observability-dashboard-and-menu-bar-supervisor.md)).
  **Published to AWS CodeCommit** (first push, after a clean ship-check + security pass).
- **Post-v1 polish (optional, if picked back up):**
  1. **Rewind / FF / END** navigation (separate nav area).
  2. **Track nav past the 8-bank** — bank-shift at the edges.
  3. **Launch-at-login** (Login Item) so the menu-bar app is always present.
  4. MCU *and* HUI selectable modes.
- **Considered & parked:** auto-declaring "main" in the handshake (Logic's classification trigger is
  undocumented; the one-time manual install persists, so it's documented instead).
- **Later / elsewhere:** other reclaimed devices as sibling repos of the `openkb-usb-midi-analyzer` workbench.

## Components
- **Headless driver** (`src/`, `npm start` at root) — the daemon that claims USB and bridges to the
  virtual MCU port, and serves the live dashboard (`:8733`) + `/health`. The shippable surface.
- **Menu-bar app** (`tray/`, `npm start`) — a macOS tray app that launches/supervises the driver,
  shows a live status glyph, and drops the input panel down on click. The day-to-day way to run it.
- **Inspector app** (`inspector/`) — an Electron + React app that visualizes the device's live inputs
  (Packet Inspector, Button Matrix, encoder gauges) and drives its outputs (LED/LCD/fader-motor) to
  test the write side. Hardened per house standards (contextIsolation, contextBridge preload, strict
  CSP, unified logging). Our reverse-engineering cockpit. Run: `cd inspector && npm install && npm run dev`.
- **Diagnostic scripts** (`scripts/`) — `tap.js` (live protocol tap: prints changed 12-byte frames with
  the changed byte marked) and `led-test.js` (walks each LED + writes the LCD to map the output side).
- **One USB claim at a time:** only one process can hold the AlphaTrack interface, so the driver, the
  inspector, and the scripts cannot read the device simultaneously.

## Related
- **Workbench / builder:** `openkb-usb-midi-analyzer` — the USB/MIDI reverse-engineering
  tool used to capture and verify this device's protocol. This driver is its first per-device spinout.
- Decisions: `docs/adr/` · Security & doctrine: `SECURITY.md` · Protocol: `docs/PROTOCOL.md` · Architecture: `docs/ARCHITECTURE.md`
