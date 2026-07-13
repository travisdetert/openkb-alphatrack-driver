# AlphaTrack driver — functionality matrix

Per-control status, **re-verified control-by-control on hardware in Logic Pro 2026-07-13**
(after resetting all "it works" assumptions). Legend: ✅ verified working · ❌ verified not
working · ⚠️ caveat · ➖ wired but not yet confirmed.

## Input — touch the AlphaTrack, Logic responds (device → Logic)

| Control | Status | Notes |
|---|---|---|
| **Fader** → volume | ✅ | Moves the **selected** track's volume (input now routes on the selected strip). |
| **MUTE / SOLO / REC** | ✅ | Act on the **selected** track; LCD reflects it. |
| **◄ / ► TRACK** → navigate selection | ✅ | Both directions move Logic's selection (send SELECT for the adjacent strip); the surface follows. Right arrow = `TRACKRIGHT` (`0x00020000`) and is **reliable** — the earlier "worn contact" call was wrong. Works within the current 8-track bank. |
| **Transport** (RWD/FF/STOP/PLAY/REC) | ⚠️ | Buttons **decode correctly** (STOP = byte 2 `0x10`, PLAY `0x08`, etc. — the earlier "weak signal" was just intermittent presses, confirmed via the dashboard bytestream) and send MCU transport notes `0x5b–0x5f`. But **Logic ignores** the transport notes (playhead doesn't move) — same class as V-Pots (open item #1). |
| **Encoders** → V-Pots | ❌ | Input decoded perfectly (bytes 8/9/10, signed). But Logic **ignores** our V-Pot CC (correct format, ring feedback stays frozen). Root cause open. |
| **Mode** (PAN/SEND/EQ/PLUG-IN/AUTO) | ➖ | Fire and send the V-Pot-assignment notes; effect unconfirmed (blocked on V-Pots). |
| **F1–F4 / SHIFT / FLIP / LOOP** | ➖ | Mapped; individual effects unconfirmed. |
| **Encoder touch / fader touch** | ➖ | Encoder touch decoded (unused); fader touch inferred from movement. |

## Feedback — Logic's state shows on the AlphaTrack (Logic → device)

| Feedback | Status | Notes |
|---|---|---|
| **Motor fader** follows selected track | ✅ | 8-bit, full travel, smooth (send-on-change). |
| **MUTE / SOLO / REC LEDs** follow selection | ✅ | REC de-blinked (record-arm blink debounced to a solid state). |
| **LCD** name + live value | ✅ | Follows selection; reflects mute/solo/rec activity. 7-char name (MCU limit). |

## Core

| Item | Status | Notes |
|---|---|---|
| Follow-selection coherent (input **and** feedback on the same track) | ✅ | The foundational fix this session. |
| MCU handshake / recognized as Mackie Control | ✅ | |
| Virtual MIDI port | ✅ | |
| Fader-motor position encoding | ✅ | 8-bit. |
| Live dashboard (`localhost:8733`) | ✅ | Conceptual mirror + MCU debug panel. |
| USB claim | ⚠️ | No auto-reconnect — replug needs a manual restart. |

## Open items (priority order)

1. **Logic ignores our V-Pot CC *and* transport notes** (but accepts faders + channel/select
   notes) — a shared root cause, likely how Logic classifies our surface (main vs. extender /
   device-type / port setup). Under research.
2. **USB auto-reconnect** — self-heal on replug.
3. **Track nav past the 8-bank** — bank-shift at the edges.
4. **Mode / plugin V-Pot workflow** (blocked on #1).
