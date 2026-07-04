# ADR-0002: Node.js runtime, reusing the workbench's proven AlphaTrack protocol code

**Status:** Accepted
**Date:** 2026-07-03
**Deciders:** Travis Detert

## Context
The AlphaTrack protocol has already been reverse-engineered and exercised against real
hardware in the workbench repo (`openkb-alphatrack-controller`) — the raw USB claim,
interrupt read/write, and event/command decoding live in `src/alphatrack-protocol.js`
and `src/connectors/alphatrack/*`, written in JavaScript. This driver needs the same
raw-USB layer plus a virtual MIDI port. We want to reuse the proven code, not rewrite it.

## Decision
We will build the driver on **Node.js**, reusing the workbench's JavaScript protocol
logic. Raw USB via **`usb`** (node-usb, N-API). Virtual MIDI via **`@julusian/midi`**
(RtMidi binding with virtual-port support on macOS/Linux).

## Alternatives considered
- **Rust or Go daemon** — rejected for v1: leaner binary, but throws away the working,
  hardware-tested JS protocol code and slows the path to a first working round-trip.
  Reconsider if the daemon needs to be a tiny dependency-free binary later.
- **`node-midi` (original)** — `@julusian/midi` is the maintained fork with prebuilds and
  the same RtMidi virtual-port capability; preferred for install reliability.

## Consequences
- **Positive:** Fastest path to a working bridge; direct reuse of tested protocol code;
  same toolchain/standards (`npm run check`) as the workbench.
- **Negative / accepted cost:** Native modules (`usb`, `@julusian/midi`) must build/prebuild
  per platform; a Node runtime is heavier than a compiled daemon. Windows virtual-MIDI
  is out of scope for v1 (see ADR-0001).
- **Follow-ups:** Port `usb-source.js` from the workbench connector; decide packaging/
  launch-at-login (launchd on macOS) when the bridge works end-to-end.
