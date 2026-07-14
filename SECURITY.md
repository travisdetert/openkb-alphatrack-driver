<!--
  SECURITY.md — security posture + the aftermarket doctrine promises.
  Append a dated entry every time a security pass runs.
-->
# Security

## Aftermarket doctrine promises
This project follows the Aftermarket Doctrine. These are promises, not aspirations:
- **Local-first.** The driver talks directly to the AlphaTrack over USB and exposes a
  local virtual MIDI port. It has **no cloud dependency** and works fully offline.
- **Zero telemetry.** This app collects nothing. No analytics, no usage tracking, no
  crash reporting, no phone-home — there is no network client in it at all.
- **Own your data.** Any settings/presets/mappings are stored in open, documented
  formats (JSON) on your machine, editable and portable.
- **Full capability.** The goal is to expose everything the hardware can do — motor,
  LEDs, LCD, touch, all inputs — not the vendor's subset.

## Threat model (one paragraph)
A headless local daemon with **no network surface**. Its trust boundaries are (1) raw
USB bytes read from the device and (2) MIDI messages received from the DAW over the
virtual port. Both are parsed and must never be able to escape their handlers (no
`eval`, no shelling out, no dynamic file paths from packet/MIDI content). The device
and the local DAW are trusted; the defense is against malformed/oversized packets and
MIDI messages causing crashes or out-of-bounds reads.

## Secrets handling
None. The driver has no credentials, tokens, accounts, or PII. Nothing is transmitted
off the machine.

## Security passes
Append-only log. Each entry: date, scope, tools run, outcome.

### 2026-07-03 — scaffold
- **Tools:** gitleaks baseline (`gitleaks dir`).
- **Findings:** none (fresh scaffold, no code paths yet).
- **Status:** ✅ baseline clean. Re-run the full pass (`/security-review` · gitleaks ·
  osv-scanner · semgrep · npm audit) before the first push once real USB/MIDI code lands.

### 2026-07-04 — inspector app added (`inspector/`)
- **Tools:** manual review · npm audit (inspector deps).
- **Scope:** the new Electron + React inspector. Built hardened per house standards:
  `contextIsolation: true`, `nodeIntegration: false`, a `contextBridge`-only IPC surface
  (`inspector/src/preload/index.js`), a strict CSP, and unified logging. No network client;
  local USB + local IPC only. The renderer interprets device bytes for display but never
  reaches Node or the filesystem.
- **Findings:** `npm audit` reports 3 dev-only advisories (esbuild/vite dev server,
  GHSA-67mh-4wv8-2f99 and related) — they affect only the Vite dev server (`npm run dev`),
  not the built/preview app or any shipped artifact. The fix requires a breaking Vite major.
- **Actions:** accepted as dev-only (see below); no runtime exposure. Root driver deps
  unaffected. Run the full deterministic-scanner pass before the first push.
- **Status:** ✅ no runtime security issues; dev-tooling advisories accepted.

### 2026-07-07 — full repo (ship-check gate)
- **Tools:** manual review · gitleaks · osv-scanner · semgrep · npm audit (driver + inspector).
- **Scope:** the full reverse-engineered driver (USB claim, MCU handshake, LED/LCD/fader I/O,
  bridge) + the inspector, after this build session. Trust boundary is untrusted device bytes
  and DAW MIDI; no network surface.
- **Findings:**
  - **gitleaks:** clean (no leaks). **semgrep** (`src` + `inspector/src`): clean.
  - **npm audit (driver, prod):** 0 vulnerabilities.
  - **osv-scanner:** the only hits are **`vite` (dev)** in `inspector/` — 3 advisories incl. one
    **High (8.2, GHSA-fx2h-pf6j-xcff)**. These are the **Vite dev-server** (`npm run dev`); they are
    **not** in the built app, not in the headless driver, and expose nothing on a normal machine.
    The fix is a breaking Vite major (via electron-vite).
- **Actions:** driver clean. Inspector's Vite-dev-server advisories **accepted as dev-only** (below).
- **Status:** ✅ no runtime/shipped security issues; dev-only advisories accepted.

### 2026-07-14 — menu-bar app + live dashboard + `/health` (ship-check gate)
- **Tools:** manual review · gitleaks · osv-scanner · semgrep · npm audit (driver + inspector + tray).
- **Scope:** the new **menu-bar supervisor** (`tray/`), which launches/manages the driver as a
  child process and shows its status; the restyled **live dashboard** (`src/dashboard.js`); and the
  **`/health`** JSON endpoint. New surface = a loopback HTTP+SSE server and a child-process spawn.
- **Findings:**
  - **gitleaks:** clean. **semgrep** (`src` + `tray` + `scripts`): only *insecure-transport* hits
    for the **loopback** HTTP server/`/health`/dashboard poll — the server binds `127.0.0.1` and
    carries no secrets; TLS on loopback is unwarranted. Accepted by design (local-first doctrine).
  - **Child-process spawn** (`tray/main.js`): argv is a **fixed** path (`src/index.js`), no
    user/network input reaches the spawn — not injectable.
  - **`/health` CORS:** removed the `Access-Control-Allow-Origin: *` header (it let any visited
    website cross-origin read device/DAW status; the tray polls via Node, so no CORS is needed).
  - **npm audit (driver, prod):** 0. **osv-scanner:** tray was on **Electron 33** with High
    advisories → **bumped to Electron 43.1.1**; tray audit now **0 vulnerabilities**. Remaining
    osv hits are only the inspector's Vite dev-server (accepted below).
- **Actions:** Electron bumped; CORS header dropped; loopback HTTP accepted as design.
- **Status:** ✅ no runtime/shipped security issues; only the previously-accepted inspector
  dev-server advisories remain.

## Accepted risks
- **Loopback HTTP dashboard + `/health` (no TLS).** The driver serves its dashboard and `/health`
  over plain HTTP bound to **`127.0.0.1`** only — never a network interface. It carries no secrets
  (device/DAW status, message rates, uptime), so TLS adds nothing on a single-user loopback. This is
  the local-first doctrine; semgrep's *insecure-transport* flag is accepted here by design.
- **Inspector Vite/esbuild dev-server advisories (dev-only; incl. one rated High).** These CVEs
  (`inspector/`, incl. GHSA-fx2h-pf6j-xcff) apply only while running the local `npm run dev`
  server; they are **not** present in the built/preview app, the headless driver, or any shipped
  artifact, and expose nothing on a normal single-user machine. Accepted. Revisit when bumping to
  a Vite major that resolves them without breaking electron-vite.
