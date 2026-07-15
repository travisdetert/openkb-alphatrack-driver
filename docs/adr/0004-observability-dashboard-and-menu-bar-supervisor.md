# ADR-0004: Observability — a loopback HTTP+SSE dashboard and a menu-bar supervisor

**Status:** Accepted
**Date:** 2026-07-14
**Deciders:** Travis Detert

## Context
The driver is a **headless daemon**. During reverse-engineering and daily use the recurring
question is simply *"is it working?"* — is the device claimed, is the DAW connected, are
messages actually flowing, and which MCU strip/byte is doing what. Answering that from logs
alone is slow, and a frozen-looking terminal is indistinguishable from a hang. Per the house
standing expectations (**observable progress**, **transparency over magic**), the driver's
state must be legible at a glance without attaching a debugger.

Two needs, slightly different:
1. **See the live state** — the raw 12-byte USB frame, the decoded controls, the MCU per-strip
   values, and a message-cadence heartbeat, ideally as a picture that looks like the device.
2. **Always-on presence** — a way to know at a glance it's alive (and to relaunch it) without
   keeping a terminal open, and to have the driver survive crashes.

## Decision
- **Serve a live dashboard from the driver itself** over **plain HTTP + Server-Sent Events on
  `127.0.0.1:8733`**, with no extra dependencies (Node's built-in `http`). It mirrors the
  bridge's state + the raw frame; a `/health` endpoint returns `{device, logic, inRate, fbRate,
  uptime}` as JSON. It adds **no second USB claim** — it only reflects state the driver already
  holds.
- **Add a macOS menu-bar app** (`tray/`, Electron) that **launches and supervises** the driver
  as a child process, tees its output to the unified log, auto-restarts it on crash, polls
  `/health` for a status glyph, and drops the dashboard panel down on click. It **does not claim
  USB** — the driver owns the device; the tray only supervises and displays.

## Alternatives considered
- **Logs / DevTools only** — rejected as the primary UX: slow feedback loop, and the whole
  point was to *stop* asking "open DevTools and paste the error." (Unified logging is kept as
  the complement, not the replacement.)
- **A WebSocket / framework stack for the dashboard** — rejected: SSE is one-way state push,
  which is exactly the shape here, and needs zero dependencies. Keeping it dep-free avoids
  adding supply-chain surface to a driver whose whole ethos is local-first and minimal.
- **Bind the dashboard to all interfaces / add TLS** — rejected: it is single-user loopback
  telemetry (no secrets), so it binds **`127.0.0.1` only** and skips TLS by design. The
  `/health` endpoint sends **no** `Access-Control-Allow-Origin`, so a visited website can't
  cross-origin read device/DAW status.
- **Make the driver itself an Electron app** — rejected: the driver must stay a headless,
  scriptable daemon (runs under launchd, in CI, over SSH). The GUI is a *separate* supervisor
  that talks to it over `/health` + the dashboard, so either can run without the other.

## Consequences
- **Positive:** "Is it working?" is answered in one glance (browser or the menu-bar dropdown);
  the raw bytestream made reverse-engineering collaborative (human turns a knob, the changed
  byte lights up); the driver self-restarts; local-first and dependency-free hold.
- **Negative / accepted cost:** the dashboard is only live while the driver runs; the menu-bar
  app is macOS-only (the driver and dashboard are cross-platform); Electron is a heavy runtime
  for a tray (kept patched — currently 43.x, tray deps 0-vuln).
- **Security:** loopback-only HTTP with no secrets is an accepted deviation from the
  "https-everywhere" lint (see `SECURITY.md`). The tray's child-process spawn uses a **fixed**
  argv (no user/network input), so it isn't injectable.

```mermaid
flowchart LR
    subgraph Tray["tray/ (menu-bar, macOS, no USB claim)"]
        SUP["supervisor: spawn + auto-restart + tee log"]
        GLYPH["glyph 🟢🟡⚪🔴"]
        WIN["dropdown panel"]
    end
    subgraph Driver["headless driver (cross-platform)"]
        BR["bridge (live state)"]
        DASH["dashboard.js<br/>:8733 SSE + /health"]
        BR --> DASH
    end
    SUP -->|spawn| Driver
    Driver -->|stdout/stderr| LOG[("/tmp/openkb-alphatrack.log")]
    DASH -->|/health 1x/s| GLYPH
    DASH -->|SSE ~30 fps| WIN
    DASH -->|http://localhost:8733| BROWSER[any browser]
```
