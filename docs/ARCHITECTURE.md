# Architecture

The project ships **three runnable surfaces** over the same AlphaTrack:
- the **headless driver** (`src/`, `npm start`) — a local-first daemon that bridges the
  device's raw USB link to a DAW as a virtual MCU port, and serves a live dashboard (the
  sections below);
- the **menu-bar app** (`tray/`, `npm start`) — a macOS tray app that *launches and
  supervises* the driver, shows a live status glyph, and drops the driver's input panel down
  on click (see [Observability & supervision](#observability--supervision));
- the **Inspector app** (`inspector/`, `npm run dev`) — an Electron + React tool that
  visualizes the device's live inputs and drives its outputs for reverse-engineering
  (see [Inspector app](#inspector-app)).

Only one process can claim the device's USB interface at a time, so the driver, inspector,
and diagnostic scripts run one at a time. (The menu-bar app doesn't claim USB itself — it
supervises the driver, which owns the claim.)

The driver follows the **openkb-control pattern**: a declarative **device profile** (what the
device is, by id, and its capability/byte maps) plus a **pluggable transport** on each
side, behind a clean boundary. Adding a device is data (a new profile); adding a delivery
protocol is one transport driver.

- **Source transport** (`usb-source.js`) — owns the raw USB link; turns device bytes into
  a **normalized event model** (`fader`/`encoder`/`button`/`touch`) and emits the raw frame
  for the dashboard. It **polls the interrupt IN endpoint continuously** (8 transfers in
  flight) so no fast press is dropped, and **self-heals on unplug/replug** via USB hotplug
  events plus a reconnect poll-loop fallback.
- **Bridge** (`bridge.js`) — the translation core; maps normalized events ↔ Mackie Control,
  tracks the selected strip / V-Pot mode / LED + fader state, and pushes a mirror of that
  state to the dashboard.
- **Sink transport** (`midi-sink.js`) — owns the virtual MIDI port; performs the MCU
  handshake, encodes events to MCU, and decodes DAW feedback back into normalized commands.
- **Device profile** (`profiles/alphatrack.js`) — declarative identity + capability + the
  USB command/decode maps (ported from the workbench). No logic, just data.
- **Dashboard** (`dashboard.js`) — a loopback HTTP + Server-Sent-Events server (`:8733`) that
  streams the driver's live state to a browser/tray panel, plus a `/health` JSON endpoint. No
  extra deps, no second USB claim — it mirrors the driver's own state.

### Confirmed 12-byte input layout (device → host, IN `0x81`)

The device streams a **fixed 12-byte state packet**; transports diff successive packets. The
byte map is confirmed on hardware (see [`docs/PROTOCOL.md`](PROTOCOL.md) and
`src/profiles/alphatrack.js`):

| Bytes | Field | Notes |
|---|---|---|
| `[2]`–`[5]` | **32-bit button word** (big-endian, `[2]`=MSB) | matched to kernel `BUTTONMASK_*`; both TRACK arrows live here (◄ `0x80000000`, ► `TRACKRIGHT 0x00020000`) |
| `[6]` | **fader position** | 8-bit `0..255`, same scale as the motor-write |
| `[7]` | touch / aux | flickers `0/40/80/c0`; semantics TBD |
| `[8]` `[9]` `[10]` | **3 rotary encoders** | each a **signed** relative delta (`0x01`=+1 CW, `0xff`=−1 CCW) |
| `[11]` | footer | constant (`0x38`/`0x58` seen) |

> The old "buttons are bytes 1–5 / encoders 6–7 / fader unidentified" guess was wrong and has
> been corrected — the byte-level truth above is what the driver actually decodes.

See also [`docs/PROTOCOL.md`](PROTOCOL.md), [ADR-0001](adr/0001-mcu-over-virtual-midi.md)
(MCU/virtual-MIDI), [ADR-0002](adr/0002-node-runtime-reuse-workbench-protocol.md) (stack),
and [ADR-0004](adr/0004-observability-dashboard-and-menu-bar-supervisor.md) (observability).

## Data flow: device ↔ transport ↔ app ↔ DAW

```mermaid
flowchart LR
    DEV[(AlphaTrack<br/>raw USB)]

    subgraph Driver["openkb-alphatrack-driver (headless daemon, local-only)"]
        direction LR
        US["usb-source.js<br/>claim iface · 8-transfer poll<br/>· hotplug auto-reconnect"]
        PROF["profiles/alphatrack.js<br/>(declarative id + maps)"]
        BR["bridge.js<br/>normalized events ⇄ MCU"]
        MS["midi-sink.js<br/>virtual MIDI · MCU codec"]
        DASH["dashboard.js<br/>HTTP + SSE · /health"]
        PROF -.configures.-> US
        PROF -.configures.-> MS
        BR -.state mirror.-> DASH
        US -.raw frame.-> DASH
    end

    VP{{"Virtual MIDI port<br/>(CoreMIDI / ALSA)"}}
    DAW[DAW as Mackie Control client]
    PANEL["live panel<br/>(browser / menu-bar dropdown)"]

    DEV -->|IN 0x81 interrupt| US
    US -->|normalized event| BR
    BR -->|MCU message| MS
    MS --> VP --> DAW

    DAW -->|MCU feedback| VP --> MS
    MS -->|device command| BR
    BR -->|fader/LED/LCD write| US
    US -->|OUT 0x02 interrupt| DEV

    DASH -->|SSE state stream| PANEL

    Driver -. no network / no cloud / no telemetry .-x DAW
```

## Observability & supervision

Because the driver is headless, its **state has to be legible** — you should be able to tell
at a glance whether it's alive, whether the device and DAW are connected, and that messages
are flowing. Two pieces provide that (decision recorded in
[ADR-0004](adr/0004-observability-dashboard-and-menu-bar-supervisor.md)):

- **Live dashboard** — `dashboard.js` mirrors the bridge's state and the raw USB frame to a
  loopback HTTP+SSE page (`http://localhost:8733`): a hardware-faithful panel (fader with the
  motor-target fill *and* a physical-hand ghost, V-Pots, LED-lit buttons, LCD) beside a
  telemetry column (per-strip MCU faders/rings, live event readouts, the raw 12-byte frame).
  A `/health` endpoint returns `{device, logic, inRate, fbRate, uptime}` as JSON.
- **Menu-bar app** (`tray/`) — launches the driver as a child process, tees its output to the
  unified log (`/tmp/openkb-alphatrack.log`), auto-restarts it on crash, polls `/health` once a
  second to show a status glyph (🟢 device+DAW · 🟡 no DAW · ⚪ no device · 🔴 driver down), and
  drops the dashboard panel down under the icon on click.

```mermaid
flowchart TB
    subgraph Tray["tray/ — macOS menu-bar app (no USB claim)"]
        SUP["supervisor<br/>spawn + auto-restart + tee log"]
        GLYPH["status glyph<br/>🟢🟡⚪🔴 (from /health)"]
        WIN["dropdown BrowserWindow<br/>(loads :8733)"]
    end

    subgraph Driver["headless driver"]
        BR["bridge.js (live state)"]
        DASH["dashboard.js<br/>:8733 · SSE + /health"]
        BR --> DASH
    end

    SUP -->|spawn node src/index.js| Driver
    Driver -->|stdout/stderr| LOG[("/tmp/openkb-alphatrack.log")]
    DASH -->|GET /health 1x/s| GLYPH
    DASH -->|SSE state ~30 fps| WIN
    WIN -->|click| USER([you])
    GLYPH --> USER
```

## Startup sequence

```mermaid
sequenceDiagram
    participant Main as index.js
    participant Prof as profiles/alphatrack
    participant USB as usb-source
    participant MIDI as midi-sink
    participant Dash as dashboard
    participant HW as AlphaTrack

    Main->>Prof: load profile (VID/PID, maps)
    Main->>Dash: start HTTP+SSE server (:8733) + /health
    Main->>MIDI: open virtual MIDI port ("AlphaTrack MCU"), answer MCU handshake
    Main->>USB: find + claim iface, bind hotplug, run init sequence
    USB->>HW: wake nudge + clear LEDs + welcome LCD
    USB->>HW: submit IN poll (8 transfers) — starts input streaming
    Main->>Main: wire bridge (USB.on(event) → MIDI.send; MIDI.on(mcu) → USB.command)
    loop running
        HW-->>USB: input packet (12 bytes)
        USB-->>MIDI: normalized → MCU
        USB-->>Dash: raw frame + events (mirror)
        MIDI-->>USB: DAW feedback → motor/LED/LCD
    end
    Note over USB,HW: on unplug → teardown + reconnect poll; on replug → re-open, re-push state
```

## Inspector app
The **Inspector** (`inspector/`) is a separate Electron + React app (built with electron-vite)
for reverse-engineering and testing the device. It shares the driver's **device layer and
profile** — its self-contained `usb-reader.js` and `device-profile.js` mirror `src/`'s USB
source and `profiles/alphatrack.js`. The main process reads the device and pushes live packets
to the renderer over a `contextBridge` IPC surface; the renderer sends output commands back the
same way. Hardened per house standards: `contextIsolation: true`, `nodeIntegration: false`, a
`contextBridge` preload, a strict CSP, and unified logging tee'd to
`/tmp/openkb-alphatrack-inspector.log`.

Because only one process can claim the AlphaTrack's USB interface, the inspector and the
headless driver/scripts **cannot read the device at the same time** — run one at a time.

```mermaid
flowchart LR
    DEV[(AlphaTrack<br/>raw USB)]

    subgraph Inspector["inspector/ (Electron app, local-only)"]
        direction LR
        subgraph Main["main process"]
            UR["usb-reader.js<br/>claim iface · read/write"]
            DP["device-profile.js<br/>(shared w/ driver)"]
            DP -.configures.-> UR
        end
        PL{{"preload<br/>contextBridge (IPC)"}}
        subgraph Renderer["React renderer (sandboxed)"]
            direction TB
            PI["Packet Inspector<br/>12 bytes, confidence-coded"]
            BM["Button Matrix<br/>(button word, bytes 2–5)"]
            EN["Encoders<br/>(bytes 8–10, signed)"]
            OUT["Outputs<br/>LED · LCD · fader motor"]
        end
    end

    DEV -->|IN packet| UR
    UR -->|live packet event| PL
    PL -->|packet| PI
    PL -->|packet| BM
    PL -->|packet| EN
    OUT -->|output command| PL
    PL -->|command| UR
    UR -->|OUT packet| DEV
```

## Logging
Headless, so logs are the primary feedback loop. The driver logs timestamped operational
lines to stdout; the **menu-bar app tees the driver's stdout/stderr to one tail-able file**,
`/tmp/openkb-alphatrack.log`, so debugging never requires DevTools or copy/paste. The Inspector
tees its main + renderer console to `/tmp/openkb-alphatrack-inspector.log` the same way. For a
live look without touching logs, open the dashboard (`:8733`) — the raw bytestream and health
header are the fastest read on "is it working?".
