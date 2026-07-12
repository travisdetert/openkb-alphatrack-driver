<!--
  PROJECT.md — the project charter.
  Status values: Idea · Building · Usable · Done · Parked
-->
# openkb-alphatrack-driver — Charter

**Status:** Usable
**Updated:** 2026-07-12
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
- [ ] Reads **all inputs** — fader position + touch, all 3 encoders, every button — and
      emits correct MCU messages *(fader = byte 6 and **every button** decode + map to MCU —
      DONE & verified in Logic. Still pending: the **3 encoders + touch strip** aren't located/mapped)*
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
- **Now:** **It's a working Mackie Control surface in Logic.** Fader → Logic, all buttons → Logic,
  Logic → LEDs (mute/solo/rec/record), LCD mirrors the scribble strip, and it follows the selected
  track (Logic's "Control Surface follows track selection", surface parked on channel 1). Full MCU
  handshake so Logic recognizes it. Protocol fully reverse-engineered (input byte map, 8-byte output
  format for LEDs/LCD, kernel-driver button masks) and documented in `docs/PROTOCOL.md`.
- **Next** (the last mile — each a focused sub-project):
  1. **Encoders + touch strip** — locate the 3 rotary encoders (and their touch sensors) in the
     input packet and map to MCU V-Pots. The fader + 3 encoders are all touch-sensitive.
  2. **Real fader-touch hand-off** — the motor hand-off currently *infers* touch from movement
     (250 ms timeout); wire in the real fader-touch sensor (input byte 7) so the motor releases the
     instant a finger lands, even without movement.
  3. **Feedback polish** — re-assert mute/solo/rec LEDs on re-bank (Logic doesn't re-push them) and
     coalesce the note-0 rec-arm blink so it can't flood/starve the output endpoint.
  - ✅ **DONE:** fader motor (8-bit position, full travel, smooth — solved 2026-07-07).
- **Later:** launch-at-login (launchd); MCU *and* HUI selectable modes; other reclaimed devices as sibling repos.
- **Known hardware:** the physical `◄`/`►` TRACK buttons on the test unit are **worn/intermittent** —
  follow-selection (select in Logic) routes around them.

## Components
- **Headless driver** (`src/`, `npm start` at root) — the daemon that claims USB and bridges to the
  virtual MCU port. The shippable surface.
- **Inspector app** (`inspector/`) — an Electron + React app that visualizes the device's live inputs
  (Packet Inspector, Button Matrix, encoder gauges) and drives its outputs (LED/LCD/fader-motor) to
  test the write side. Hardened per house standards (contextIsolation, contextBridge preload, strict
  CSP, unified logging). Our reverse-engineering cockpit. Run: `cd inspector && npm install && npm run dev`.
- **Diagnostic scripts** (`scripts/`) — `tap.js` (live protocol tap: prints changed 12-byte frames with
  the changed byte marked) and `led-test.js` (walks each LED + writes the LCD to map the output side).
- **One USB claim at a time:** only one process can hold the AlphaTrack interface, so the driver, the
  inspector, and the scripts cannot read the device simultaneously.

## Related
- **Workbench / builder:** `openkb-alphatrack-controller` — the USB/MIDI reverse-engineering
  tool used to capture and verify this device's protocol. This driver is its first per-device spinout.
- Decisions: `docs/adr/` · Security & doctrine: `SECURITY.md` · Protocol: `docs/PROTOCOL.md` · Architecture: `docs/ARCHITECTURE.md`
