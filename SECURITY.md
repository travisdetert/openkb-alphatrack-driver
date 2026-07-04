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

## Accepted risks
- **Inspector dev-server advisories (Low, dev-only).** esbuild/vite dev-server CVEs
  (`inspector/`) apply only while running `npm run dev` locally; they are not present in
  the built app and expose nothing on a normal machine. Revisit when bumping to a Vite
  major that resolves them without breaking electron-vite.
