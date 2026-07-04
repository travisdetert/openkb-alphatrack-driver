# Architecture

The project ships **two runnable surfaces** over the same AlphaTrack:
- the **headless driver** (`src/`, `npm start`) — a local-first daemon that bridges the
  device's raw USB link to a DAW as a virtual MCU port (the sections below);
- the **Inspector app** (`inspector/`, `npm run dev`) — an Electron + React tool that
  visualizes the device's live inputs and drives its outputs for reverse-engineering
  (see [Inspector app](#inspector-app)).

Only one process can claim the device's USB interface at a time, so they run one at a time.

The driver follows the **openkb-control pattern**: a declarative **device profile** (what the
device is, by id, and its capability/byte maps) plus a **pluggable transport** on each
side, behind a clean boundary. Adding a device is data (a new profile); adding a delivery
protocol is one transport driver.

- **Source transport** (`usb-source.js`) — owns the raw USB link; turns device bytes into
  a **normalized event model** (`fader`/`encoder`/`button`/`touch`). Note: the device only
  begins streaming input after the init sequence sends a **STATUS request (`0x01`) after the
  wake packet** — without it the device is silent. Live capture also corrected the 12-byte IN
  layout: **buttons are bytes 1–5**, **encoders bytes 6–7**, byte 11 a constant `0x38` footer;
  the fader byte(s) are NOT bytes 4–5 and remain unidentified. See [`docs/PROTOCOL.md`](PROTOCOL.md).
- **Bridge** (`bridge.js`) — the translation core; maps normalized events ↔ Mackie Control.
- **Sink transport** (`midi-sink.js`) — owns the virtual MIDI port; encodes events to MCU
  and decodes DAW feedback back into normalized device commands.
- **Device profile** (`profiles/alphatrack.js`) — declarative identity + capability + the
  USB command/decode maps (ported from the workbench). No logic, just data.

See also [`docs/PROTOCOL.md`](PROTOCOL.md), [ADR-0001](adr/0001-mcu-over-virtual-midi.md)
(MCU/virtual-MIDI), and [ADR-0002](adr/0002-node-runtime-reuse-workbench-protocol.md) (stack).

## Data flow: device ↔ transport ↔ app ↔ DAW

```mermaid
flowchart LR
    DEV[(AlphaTrack<br/>raw USB)]

    subgraph Driver["openkb-alphatrack-driver (headless daemon, local-only)"]
        direction LR
        US["usb-source.js<br/>claim iface · interrupt R/W"]
        PROF["profiles/alphatrack.js<br/>(declarative id + maps)"]
        BR["bridge.js<br/>normalized events ⇄ MCU"]
        MS["midi-sink.js<br/>virtual MIDI · MCU codec"]
        PROF -.configures.-> US
        PROF -.configures.-> MS
    end

    VP{{"Virtual MIDI port<br/>(CoreMIDI / ALSA)"}}
    DAW[DAW as Mackie Control client]

    DEV -->|IN 0x81 interrupt| US
    US -->|normalized event| BR
    BR -->|MCU message| MS
    MS --> VP --> DAW

    DAW -->|MCU feedback| VP --> MS
    MS -->|device command| BR
    BR -->|fader/LED/LCD write| US
    US -->|OUT 0x02 interrupt| DEV

    Driver -. no network / no cloud / no telemetry .-x DAW
```

## Startup sequence

```mermaid
sequenceDiagram
    participant Main as index.js
    participant Prof as profiles/alphatrack
    participant USB as usb-source
    participant MIDI as midi-sink
    participant HW as AlphaTrack

    Main->>Prof: load profile (VID/PID, maps)
    Main->>MIDI: open virtual MIDI port ("AlphaTrack MCU")
    Main->>USB: find + claim iface, run init sequence
    USB->>HW: wake + STATUS request (0x01) — starts input streaming
    USB->>HW: LCD/LED + center-fader + set-mode
    Main->>Main: wire bridge (USB.on(event) → MIDI.send; MIDI.on(mcu) → USB.command)
    loop running
        HW-->>USB: input packet
        USB-->>MIDI: normalized → MCU
        HW--x MIDI: (DAW feedback flows the other way)
    end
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
            BM["Button Matrix<br/>(bytes 1–5)"]
            EN["Encoders<br/>(bytes 6–7)"]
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
Headless, so logs are the primary feedback loop — funnel to one tail-able file
(`/tmp/openkb-alphatrack-driver.log`) as well as stdout (planned; see Now/Next). The Inspector
tees its main + renderer console to `/tmp/openkb-alphatrack-inspector.log` the same way.
