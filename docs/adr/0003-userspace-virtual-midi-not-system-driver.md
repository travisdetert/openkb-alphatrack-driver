# ADR-0003: Expose the AlphaTrack via a userspace virtual MIDI port, not a system MIDI driver

**Status:** Accepted
**Date:** 2026-07-06
**Deciders:** Travis Detert

## Context
The AlphaTrack is not USB-MIDI class-compliant — on its own it publishes *nothing* to
CoreMIDI, so no DAW can see it and it never appears in **Audio MIDI Setup**. To use it we
must present it to the OS as MIDI. On macOS there are two fundamentally different ways to
do that:

1. **Userspace app + virtual endpoint** — a running program creates a virtual CoreMIDI
   source/destination (via `MIDISourceCreate`/`MIDIDestinationCreate`; RtMidi does this).
   Any MIDI app can open it, but it is *app-scoped*: it exists only while the app runs and
   CoreMIDI does not file it under a **device** in the MIDI Studio graph — so it works in
   DAWs but shows **no icon in Audio MIDI Setup**.
2. **System MIDI driver** — a CoreMIDI driver plug-in (or **DriverKit** on recent macOS),
   installed under `/Library/Audio/MIDI Drivers/` and loaded by the system `MIDIServer`,
   which claims the USB device and publishes a **persistent** CoreMIDI device + endpoints.
   This is what appears as a normal device in Audio MIDI Setup, present even with no app
   running. **It is also exactly what the original Frontier driver was — and what stopped
   working on modern macOS, which is why this device needed reclaiming.**

The question: accept the userspace virtual-port approach (no Audio MIDI Setup icon, needs
our driver running), or build a system driver so the AlphaTrack shows up as a "normal"
MIDI device?

## Decision
We will expose the AlphaTrack as a **userspace-created virtual MIDI port** (RtMidi /
`@julusian/midi`) from our headless driver. We will **not** write a system CoreMIDI /
DriverKit driver.

## Alternatives considered
- **System CoreMIDI / DriverKit driver** — rejected. macOS-only; requires code signing +
  notarization and (for DriverKit) a system-extension **entitlement from Apple** that is
  hard to obtain for indie distribution; runs as a system extension; and it is the exact
  class of vendor system-driver that rotted across an OS update and bricked the device in
  the first place. Rebuilding it re-invites that fragility — the opposite of the reclaim goal.
- **CoreMIDI external-device registration (cosmetic middle path)** — have our driver make
  native CoreMIDI calls (`MIDIDeviceCreate` + `MIDISetupAddDevice` …) so an icon appears in
  Audio MIDI Setup. Rejected for now: macOS-only, needs native code beyond our MIDI library,
  and is purely cosmetic — it doesn't change functionality.
- **Route through the IAC Driver** — rejected: doesn't create a named "AlphaTrack" device,
  adds a manual setup step, and is just borrowing a pre-existing virtual bus.

## Consequences
- **Positive:** Cross-platform (CoreMIDI on macOS, ALSA on Linux); no system driver / kext /
  signing / entitlement battles; local-first; **survives macOS updates**; all the reverse-
  engineered protocol work is reused unchanged. Verified working bidirectionally in Logic
  (handshake + fader + buttons + LED feedback).
- **Negative / accepted cost:** No icon in **Audio MIDI Setup** (cosmetic — the port is a
  valid CoreMIDI endpoint regardless, and DAWs see it fine). The port exists **only while
  our driver runs**, and is not auto-present on unplug/replug. Because the raw device is not
  class-compliant, nothing appears to CoreMIDI at all until the driver is running.
- **Follow-ups:** If persistence or an Audio-MIDI-Setup presence ever becomes a hard
  requirement, revisit the **CoreMIDI external-device registration** middle path (still
  userspace) *before* ever considering a full system driver.

```mermaid
flowchart TB
    HW[(AlphaTrack — raw USB,<br/>NOT MIDI-class-compliant)]

    subgraph Chosen["CHOSEN: userspace virtual port"]
        direction TB
        APP["our driver (running)"]
        VP["virtual CoreMIDI endpoint<br/>'AlphaTrack MCU'"]
        APP --> VP
    end

    subgraph Rejected["REJECTED: system MIDI driver"]
        direction TB
        DRV["CoreMIDI / DriverKit driver<br/>(/Library/Audio/MIDI Drivers, MIDIServer)"]
        DEV["persistent CoreMIDI device"]
        DRV --> DEV
    end

    HW -->|our driver claims USB| APP
    HW -.->|system driver would claim USB| DRV

    VP -->|visible in DAW port lists ✓| DAW[DAWs / Logic]
    VP -. no icon in Audio MIDI Setup .-x AMS[Audio MIDI Setup]
    DEV -->|icon in Audio MIDI Setup ✓| AMS
    DEV -->|but: macOS-only, signed system ext,<br/>breaks on OS updates ✗| ROT[(the fragility<br/>that killed the original)]
```
