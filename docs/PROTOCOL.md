# AlphaTrack Protocol — capture plan & living reference

This doc is both **the plan** for capturing/verifying the AlphaTrack protocol and **the
living record** of what we've confirmed. Update the "Confirmed protocol" section as facts
land; record protocol/transport decisions as ADRs.

## How we capture & verify
The reverse-engineering happens in the **workbench** repo, `openkb-alphatrack-controller`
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

**⚠️ The workbench's byte map was partly wrong — corrected here from live capture (2026-07-03):**
Live `tap.js` capture while pressing buttons showed momentary single-bit values in
**bytes 1, 2, 3, 4 AND 5** — i.e. those are a **button matrix**, NOT a fader:
- `[0]` status (constant `0x00` at rest observed)
- `[1]`–`[5]` **button banks** (bitmasks; each press sets one bit, clears on release).
  Confirmed bits so far: `[1]`=REC(0x01); `[4]`=0x01/02/04/08/10/40; `[3]`=0x80/0x04; `[2]`=0x20; `[5]`=0x40.
  Full name↔bit table still to be mapped by isolating each button.
- `[6]` **fader position — CONFIRMED** (isolated slide capture 2026-07-04). 8-bit, `0..255`.
  Ramps smoothly/monotonically as the fader slides (up-runs then down-runs, no wrap). This is
  what earlier captures mistook for an "encoder sweep".
- `[7]` **touch / aux — TBD.** Flickers between `0x00 / 0x40 / 0x80 / 0xc0` while the fader is
  handled; does NOT extend fader resolution (combining it with `[6]` produces noise). Likely the
  fader touch sensor or an aux flag — not yet decoded.
- `[8]`,`[9]`,`[10]` `0x00` (unused/unseen so far)
- `[11]` footer/status marker — constant within a session (`0x38` and `0x58` seen across sessions)

**Fader = byte 6 (8-bit).** The old "bytes 4–5" guess was wrong — those are buttons.
**Still TBD:** the three rotary encoders and the touch strip — need isolated per-encoder
captures (byte 7 is the first suspect for touch).

### Outputs (host → device, OUT 0x02) — CONFIRMED. 8-byte packets, `[0]` = command
- **LEDs** — `[0x10, mask1, mask2, 0…]` (mask1 REC/SOLO/MUTE/SELECT/PAN/SEND/EQ/PLUGIN; mask2 AUTO/TOUCH/READ/WRITE/TRIM/LATCH)
- **LCD text** — `[0x20, line, position, c0..c4]` — ≤5 chars/command; geometry 2×16
- **LCD clear** — `[0x30, 0…]`
- **Fader motor** — `[0x40, pos&0xFF, (pos>>8)&0x03, 0…]` — 10-bit target (0..1023)
- **Mode** — `[0x60, mode, 0…]` (0=Normal). **Init** = wake `[0x00×8]` then set-normal-mode.

## MCU mapping (host ↔ DAW, virtual MIDI) — see ADR-0001
The bridge maps the normalized device model onto Mackie Control:
- Fader position/touch ↔ MCU pitch-bend on the fader channel + touch note.
- Encoders ↔ MCU V-Pot relative CCs.
- Buttons ↔ MCU note-on/off assignments.
- DAW feedback (fader target, LED/rec/mute states, LCD scribble-strip/timecode) ↔ device
  motor/LED/LCD writes.
_Fill in the exact MCU note/CC table as the mapping is implemented._
