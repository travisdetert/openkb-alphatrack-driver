# AlphaTrack Protocol — capture plan & living reference

This doc is both **the plan** for capturing/verifying the AlphaTrack protocol and **the
living record** of what we've confirmed. Update the "Confirmed protocol" section as facts
land; record protocol/transport decisions as ADRs.

## How we capture & verify
The reverse-engineering happens in the **workbench** repo, `openkb-usb-midi-analyzer`
— that app enumerates the device, captures raw interrupt traffic (hex/ASCII), decodes it,
and can send commands back to a live AlphaTrack. Workflow:
1. **Capture inputs:** plug in the AlphaTrack, connect via the workbench, and record raw
   IN packets while operating each control (fader, each encoder, every button, fader touch).
   Note the byte layout per event type.
2. **Verify outputs:** send candidate OUT packets from the workbench and observe the device
   (LEDs light, LCD text appears, fader motor moves). Record the working command bytes.
3. **Port here:** translate the confirmed byte layouts into `src/transports/usb-source.js`
   (IN → normalized events) and the device-command side of `src/transports/midi-sink.js`
   (feedback → OUT bytes), driven by the declarative `src/profiles/alphatrack.js`.
4. **Cross-check** against community notes (the AlphaTrack protocol was documented by the
   Linux/`alphatrack` community and Frontier's SDK) for anything hardware access can't reveal.

## Transport facts (confirmed via workbench capture)
- **USB IDs:** VID `0x165b` (Frontier Design), PID `0xfad1`.
- **Not USB-MIDI class-compliant** — raw interface, must be claimed directly.
- **Endpoints:** IN `0x81` (interrupt, 64-byte max packet), OUT `0x02` (interrupt, 64-byte).
- **Init:** device requires a wake/null packet + an initialization sequence before it
  reports input or accepts display/LED writes (see workbench `connectors/alphatrack/`).

## Confirmed protocol (fill in as verified)
> Populate from workbench captures. Byte offsets are within the 8-byte logical message.

### Inputs (device → host, IN 0x81) — 12-byte fixed state packet
The device sends a **fixed 12-byte state packet** (not command-tagged). Consumers diff
successive packets (see `src/transports/usb-source.js`).

**Byte map — corrected from live capture + the Linux kernel driver
(`drivers/staging/frontier/alphatrack.{c,h}`):**
- `[0]` status (constant `0x00` at rest observed)
- `[1]` unmapped (a stray `0x01` seen; NOT part of the button word)
- `[2]`–`[5]` **32-bit button word, big-endian** (`[2]` = MSB):
  `word = (p[2]<<24)|(p[3]<<16)|(p[4]<<8)|p[5]`, matched against the kernel `BUTTONMASK_*`
  values (PLAY `0x08000000`, STOP `0x10000000`, TRACKSOLO `0x00800000`, TRACKMUTE `0x00040000`,
  TRACKREC `0x00001000`, F1-F4, PAN/SEND/EQ/PLUGIN/AUTO, REW/FF/LOOP, FLIP/SHIFT,
  TRACKLEFT/RIGHT, TOUCH1/2/3 …). **Byte order CONFIRMED 2026-07-05** by pressing
  PLAY→`[2]`.3, STOP→`[2]`.4, MUTE→`[3]`.2, SOLO→`[3]`.7. See `src/profiles/alphatrack.js` `buttons`.
- `[6]` **fader position — CONFIRMED** (isolated slide capture 2026-07-04). 8-bit, `0..255`.
  Ramps smoothly/monotonically as the fader slides (up-runs then down-runs, no wrap). This is
  what earlier captures mistook for an "encoder sweep".
- `[7]` **touch / aux — TBD.** Flickers between `0x00 / 0x40 / 0x80 / 0xc0` while the fader is
  handled; does NOT extend fader resolution (combining it with `[6]` produces noise). Likely the
  fader touch sensor or an aux flag — not yet decoded.
- `[8]`,`[9]`,`[10]` **the three rotary encoders — CONFIRMED** (tap capture 2026-07-09). Each
  byte is a **signed relative delta** for one encoder: `0x01` = +1 (CW), `0xff` = −1 (CCW),
  pulsing back to `0x00` per detent (per-report, not an absolute position). The encoders' own
  **touch** sensors are TOUCH1/2/3 in the button word (`0x08`/`0x10`/`0x20`).
- `[11]` footer/status marker — constant within a session (`0x38` and `0x58` seen across sessions)

**Fader = byte 6 (8-bit).** The old "bytes 4–5" guess was wrong — those are buttons.
**Encoders = bytes 8/9/10 (signed deltas).** The one field still unmapped is the touch/aux
byte `[7]` (flickers `0/40/80/c0` while the fader is handled).

### Outputs (host → device, OUT 0x02) — 8-byte commands. `[0]`=`0x00` always; `[1]`=type
Format from the userspace driver paired with the kernel module
(github.com/harryhaaren/Alphatrack-Linux-Kernel-module). **LCD write CONFIRMED on
hardware 2026-07-06** (displayed "AlphaTrack / reclaimed! :)"); LEDs use the same format.
- **LED** — `[0x00, 0x00, lightId(0..22), on?1:0, 0,0,0,0]` — **one LED per command**.
  LightID: EQ 0 · OUT 1 · F2 2 · SEND 3 · IN 4 · F1 5 · PAN 6 · SHIFT 9 · TRACKMUTE 10 ·
  TRACKSOLO 11 · TRACKREC 12 · READ 13 · WRITE 14 · ANYSOLO 15 · AUTO 16 · F4 17 · RECORD 18 ·
  WINDOW 19 · PLUGIN 20 · F3 21 · LOOP 22. e.g. RECORD on = `00 00 12 01 00 00 00 00`.
- **LCD** — `[0x00, 0x01, cell(0..7), c0,c1,c2,c3, 0]` — **4 chars per cell**; cells 0-3 = row 0,
  4-7 = row 1. e.g. "TEST" top-left = `00 01 00 54 45 53 54 00`.
- **Fader motor** — `[0x00, 0x02, pos, 0x00]` where **`pos` is a plain 8-bit position (0..255)**
  in byte 2 — the SAME scale the device reports on input byte 6. **SOLVED on hardware 2026-07-07**
  (`scripts/fader-range.js`): `byte2=0x7f` sits at exactly half travel, `byte2=0xff` reaches the
  top; byte 3 is unused for position. The long-standing "erratic / only reaches partway / chatters"
  behaviour was a **scale bug**, not a byte-layout one — old code sent `pos & 0xff` from a 10-bit
  `pos`, so byte 2 **wrapped every 256**. The fader is a servo: **stream the target** to hold it
  (bridge hold loop, ~33 Hz) and **stop streaming / hand off on touch** to release. Enabled in the
  bridge via `_motorEnabled`. (Reverse-engineered with `scripts/fader-calibrate.js` + `fader-range.js`.)
- **Init** — none required; streaming starts when the IN poll is submitted. The driver
  just clears LEDs + writes a welcome message on connect.

## MCU mapping (host ↔ DAW, virtual MIDI) — see ADR-0001
The bridge maps the normalized device model onto Mackie Control:
- Fader position/touch ↔ MCU pitch-bend on the fader channel + touch note.
- Encoders ↔ MCU V-Pot relative CCs.
- Buttons ↔ MCU note-on/off assignments.
- DAW feedback (fader target, LED/rec/mute states, LCD scribble-strip/timecode) ↔ device
  motor/LED/LCD writes.

**Track navigation — CONFIRMED working.** The `◄`/`►` TRACK arrows move the **selected track**
by ±1 within Logic's visible 8-track bank, and the mute/solo/rec LEDs + LCD follow the new
selection. The bridge implements this by emitting an MCU **channel-SELECT note** for the
adjacent strip (`0x18 + clamp(selectedStrip ± 1)`) rather than a bank shift — which keeps input
and feedback coherent on the same track. Both arrows live in the 32-bit button word
(◄ = `TRACKPREV 0x80000000`, ► = `TRACKRIGHT 0x00020000` — an earlier "byte 1 bit 0" guess for
`►` was wrong).

> **Myth busted — the "worn RIGHT contact."** `►` and other buttons were long blamed on
> intermittent/worn hardware. They weren't: fast presses (<~50 ms) were being **dropped by a
> single-transfer USB poll**. Submitting the IN endpoint poll **continuously (8 transfers in
> flight)** made every press register reliably. Banking *past* the 8-track bank edge (a true MCU
> Bank Left/Right) is still backlog.
