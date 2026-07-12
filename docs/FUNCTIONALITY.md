# AlphaTrack driver — functionality matrix

Status of every control path as of 2026-07-12, verified on hardware in Logic Pro.
Legend: ✅ works · ⚠️ works with a caveat · ❌ not working · ➖ wired but unconfirmed.

## Input — you touch the AlphaTrack, Logic responds (device → Logic)

| Control | Status | Notes |
|---|---|---|
| **Fader** → track volume | ✅ | Moving the fader changes Logic's volume. |
| **REC / SOLO / MUTE** buttons | ⚠️ | Work, **but sent on the fixed first bank strip (strip 0), not the selected strip** — so they only affect the *selected* track when it happens to sit at bank position 0. Output should follow selection like feedback does (see Known gaps). |
| **◄ TRACK** (left) | ✅ | Banks / selects. |
| **► TRACK** (right) | ⚠️ | Worn/intermittent physical contact on this unit — fires ~1 in 5. Hardware, not code. |
| **Transport** (PLAY/STOP/REW/FF/REC/LOOP) | ❌ | The bottom-row transport buttons **don't register as input events** — need to re-confirm their decode (they matched earlier during byte-mapping, so likely a decode edge or this unit's buttons). |
| **Encoders** → V-Pots | ❌ | Input decoded perfectly (bytes 8/9/10, signed deltas). But Logic **ignores our V-Pot CC** — its ring feedback stays frozen while faders/notes are processed. Correct byte format (verified vs. working MCU implementations); the reason Logic won't act on it is still open. |
| **Mode** buttons (PAN/SEND/EQ/PLUG-IN/AUTO) | ➖ | Send the MCU V-Pot-assignment notes; effect unconfirmed (blocked on V-Pots). Intended: assign the 3 encoders to pan / send / EQ / **loaded-plugin** params of the selected track. |
| **F1–F4 / SHIFT / FLIP / LOOP** | ➖ | Mapped to MCU notes; individual effects unconfirmed. |
| **Encoder touch** (TOUCH1/2/3) | ➖ | Decoded (button word), not yet mapped to MCU V-Pot touch. |
| **Fader touch** | ✅ | Inferred from fader movement (250 ms) to hand off the motor. Real byte-7 touch is a follow-up. |

## Feedback — Logic's state shows on the AlphaTrack (Logic → device)

| Feedback | Status | Notes |
|---|---|---|
| **Motor fader** follows selected track | ✅ | 8-bit position, full travel, smooth (send-on-change). Solved. |
| **MUTE / SOLO / REC LEDs** follow selected track | ✅ | |
| **LCD**: selected track name + live value | ✅ | 7-char name (Logic's MCU truncation). |
| **Follows track selection** | ✅ | Software follow via MCU SELECT notes — behaves as a one-channel surface without needing Logic's follows-selection preference. |
| Record-arm LED blink | ✅ | Mirrors Logic's armed-track blink. |
| V-Pot ring / VU meters | ➖ | Received from Logic; unused (AlphaTrack has no ring LEDs). |

## Core

| Item | Status | Notes |
|---|---|---|
| USB raw-interface claim | ⚠️ | Works; **no auto-reconnect** — unplug/replug needs a manual driver restart. |
| MCU handshake / recognized as Mackie Control | ✅ | |
| Virtual MIDI port ("AlphaTrack MCU") | ✅ | |
| Fader-motor position encoding | ✅ | 8-bit value in byte 2 — solved. |
| Live dashboard (`localhost:8733`) | ✅ | Conceptual device mirror + MCU debug panel. |

## Known gaps / open items

1. **Output doesn't follow selection.** Feedback follows the selected strip, but input
   (fader, mute/solo/rec) is hardcoded to bank strip 0. Fix: route all output on
   `selectedStrip` (like the encoder now does) so interacting always affects the selected
   track.
2. **V-Pot input ignored by Logic** — format is correct, Logic won't act on it. Root cause open.
3. **Transport buttons** don't fire as input — re-verify decode.
4. **USB auto-reconnect** — self-heal on replug (macOS self-healing pattern).
5. **Encoder → plugin params** — the PAN/SEND/EQ/PLUG-IN mode workflow (blocked on #2).
