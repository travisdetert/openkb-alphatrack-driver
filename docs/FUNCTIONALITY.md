# AlphaTrack driver — functionality matrix

Per-control status, verified control-by-control on hardware in Logic Pro (2026-07-14).
Legend: ✅ verified working · ⚠️ caveat · ➖ wired but not yet confirmed · 🔭 backlog.

## ⚙️ Required Logic setup (important)

Logic must install the surface as a **main Mackie Control**, *not* an Extender. If Logic
auto-detects it as an "Extender (XT)", **transport and the master section won't work** (an
extender has channel strips + V-Pots but no transport). Fix in **Settings → Control Surfaces
→ Setup**: delete the auto-detected device, **New → Install… → Mackie Designs → "Mackie
Control"** (not Extender), and set both its In/Out ports to **"AlphaTrack MCU."** After many
reconnect cycles, also reset the CS prefs (`~/Library/Preferences/com.apple.logic.pro.cs`).

## Input — touch the AlphaTrack, Logic responds (device → Logic)

| Control | Status | Notes |
|---|---|---|
| **Fader** → volume | ✅ | Selected track. |
| **MUTE / SOLO / REC** | ✅ | Selected track; LCD reflects it. |
| **◄ / ► TRACK** → navigate selection | ✅ | Both directions; surface follows (within the 8-track bank). Right arrow = `TRACKRIGHT`, reliable. |
| **Transport: STOP / PLAY / REC** | ✅ | Control Logic's transport — once installed as **main** (see setup above). |
| **Encoders → V-Pots** | ✅ | Adjust the selected track's params; PAN mode confirmed. The PAN/SEND/EQ/PLUG-IN buttons reassign what they control. |
| Rewind / FF / END | 🔭 | Backlog — separate nav area, not yet mapped. |
| **Mode** (PAN/SEND/EQ/PLUG-IN/AUTO) | ✅ | Reassign what the V-Pots control; the assignment **indicator LEDs** light to match (Logic feedback confirmed). |
| **F1–F4 / SHIFT** | ✅ | F-keys switch Logic screensets/windows; SHIFT modifies them (e.g. SHIFT+F shows/hides panels). |
| **LOOP** | ✅ | Toggles Logic's cycle region. |
| **FLIP** | ✅ | Toggles Logic's fader↔V-Pot swap; **auto-forced OFF at connect** so the surface never starts stranded in the swap. |
| **Encoder touch / fader touch** | ➖ | Encoder touch decoded (unused); fader touch inferred from movement. |

## Feedback — Logic's state shows on the AlphaTrack (Logic → device)

| Feedback | Status | Notes |
|---|---|---|
| **Motor fader** follows selected track | ✅ | 8-bit, full travel, smooth. |
| **MUTE / SOLO / REC LEDs** follow selection | ✅ | REC de-blinked (arm blink → solid). |
| **LCD** name + live value | ✅ | Follows selection; reflects activity. |
| **V-Pot assignment indicator LEDs** (PAN/SEND/EQ/PLUG-IN) | ✅ | Light to show the active encoder mode. |

## Core

| Item | Status | Notes |
|---|---|---|
| Follow-selection coherent (input **and** feedback on the same track) | ✅ | |
| **Button registration** | ✅ | Interrupt endpoint polled continuously (8 transfers @ 10 ms). The old "flaky/worn" buttons were **fast presses dropped by the poll** — not hardware. |
| MCU handshake / recognized as **main** Mackie Control | ✅ | Answer-only handshake (no double-registration). |
| Virtual MIDI port · Fader-motor encoding | ✅ | |
| **Live dashboard** (`:8733`) | ✅ | Hardware-faithful panel (fader with motor-fill + physical-hand ghost, V-Pots, LED buttons, LCD) + telemetry column (per-strip MCU faders/rings, live event readouts, raw 12-byte frame). SSE-driven. |
| **Menu-bar app** (`tray/`) | ✅ | macOS tray that launches/manages the driver, shows a live status glyph, drops the input panel down on click, auto-restarts on crash. |
| **Health / cadence** | ✅ | `/health` endpoint + dashboard header: device/DAW status, live input & feedback message rates, heartbeat, uptime. |
| USB claim + **auto-reconnect** | ✅ | Self-heals on unplug/replug (hotplug + poll-loop fallback, state re-pushed) — no manual restart. |

## Open items

1. **Auto-declare "main"** in the handshake so Logic doesn't need the manual main-vs-extender
   setup (device-id / version-reply — the exact trigger is undocumented).
2. **Rewind / FF / END** navigation (🔭 backlog).
3. **Track nav past the 8-bank** — bank-shift at the edges.
