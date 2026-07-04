# ADR-0001: Expose the AlphaTrack as Mackie Control (MCU) over a virtual MIDI port

**Status:** Accepted
**Date:** 2026-07-03
**Deciders:** Travis Detert

## Context
The AlphaTrack is not USB-MIDI class-compliant — it presents a raw USB interface with
interrupt endpoints (`0x81` IN / `0x02` OUT), confirmed by capture in the workbench
repo. No DAW can talk to it directly. To make it useful again we must translate its
raw protocol into a control-surface protocol a DAW already understands, delivered over
a transport a DAW already listens on. The realistic options for the DAW-facing protocol
are Mackie Control (MCU) and Mackie HUI; the realistic delivery transport on macOS is a
virtual MIDI port (CoreMIDI).

## Decision
We will translate AlphaTrack I/O to **Mackie Control (MCU)** and expose it on a
**virtual MIDI port** the driver creates (CoreMIDI on macOS; ALSA on Linux). The DAW
sees a standard single-fader Mackie Control surface.

## Alternatives considered
- **HUI** — rejected for v1: narrower reach (primarily Pro Tools). MCU is supported by
  Logic, Cubase, Reaper, Studio One, Live, and more. HUI remains a future selectable mode.
- **Native/proprietary protocol per DAW (what the vendor driver did)** — rejected:
  enormous surface, per-DAW plugins, and exactly the fragile vendor-specific approach
  that died. A standard MCU surface is portable and outlives any one DAW.
- **Require the user to run a separate virtual-MIDI utility (IAC bus / loopMIDI)** —
  rejected as the default: the driver creating its own virtual port is a better
  local-first experience. (Falling back to an existing IAC port stays an option.)

## Consequences
- **Positive:** Works across most modern DAWs with zero per-DAW code; portable and durable.
- **Negative / accepted cost:** MCU's single-fader model doesn't expose every AlphaTrack
  nuance 1:1; some device affordances map approximately. Windows lacks native virtual
  MIDI in the common bindings (a loopMIDI-style port would be required there) — macOS is
  the v1 target.
- **Follow-ups:** ADR-0002 (runtime/stack). A future ADR if/when HUI mode is added.
