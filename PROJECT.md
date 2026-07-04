<!--
  PROJECT.md — the project charter.
  Status values: Idea · Building · Usable · Done · Parked
-->
# openkb-alphatrack-driver — Charter

**Status:** Building
**Updated:** 2026-07-04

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
      emits correct MCU messages *(input streaming now VERIFIED — the init fix (STATUS request
      after wake) makes the device stream; buttons decode from bytes 1–5 and encoders from bytes
      6–7 per live `tap.js` capture. Still pending: the fader byte(s) are unidentified (NOT bytes
      4–5 as the workbench assumed), and the full button/encoder→MCU map is partial)*
- [ ] Drives **all outputs** from DAW feedback — fader motor, LEDs, and LCD strip text
      *(motorized fader from DAW pitch-bend done; LED + LCD output verified writable via the
      inspector + `led-test.js`; DAW-feedback→LED/LCD mapping TODO)*
- [x] Exposes a **virtual MIDI port** — "AlphaTrack MCU" created and confirmed VISIBLE to other
      MIDI clients (2026-07-04) *(DAW-recognizes-as-Mackie-Control still to verify — see round-trip item)*
- [ ] Round-trip verified in at least one real DAW (fader move ↔ DAW, DAW meter ↔ LCD/LED)
- [x] Runs headless as a background daemon; local-first, **zero telemetry** (SECURITY.md)
- [x] Runs/builds from a fresh checkout (README documents how) — `npm install` clean (0 vulns)
- [x] Lint clean + syntax/type-check passes (`npm run check`)
- [ ] Security pass run; findings fixed or accepted (SECURITY.md)
- [ ] Notable decisions recorded (`docs/adr/`) and data flow diagrammed (`docs/ARCHITECTURE.md`)

## Now / Next
- **Now:** Device is **live**. The init fix (a STATUS request after wake) makes the AlphaTrack
  stream input — this was THE bug behind "no input events." Live capture corrected the byte map:
  buttons are bytes 1–5, encoders bytes 6–7, byte 11 a constant `0x38` footer. The virtual
  "AlphaTrack MCU" port is created and confirmed visible to other MIDI clients. Chasing the one
  remaining unknown: which byte(s) carry the fader (an isolated slow-slide capture will show it).
- **Next:**
  1. **Identify the fader byte(s)** via an isolated fader-slide capture, then finish device↔MCU mapping.
  2. **Verify in a DAW** — add a Mackie Control surface on "AlphaTrack MCU"; confirm fader move ↔ DAW fader.
  3. Map the remaining buttons/encoders to MCU; add DAW→device **LED + LCD** feedback.
  4. Add a launch-at-login story (launchd).
- **Later:** MCU *and* HUI selectable modes; other reclaimed devices as sibling repos.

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
