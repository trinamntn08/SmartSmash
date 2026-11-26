# 0002. Source-linked media evidence

## Context

The pure calculator and desktop reviewer can be exercised with known motion while the standard Pixel 6 capture clock and file route are being qualified. A video track can play normally even when its timestamps differ from capture time.

## Decision

The first browser adapter reads generated AVC MP4 media paired with a versioned local manifest linked to the exact file hash, byte length, and track. The fixture generator independently checks sample timing and decoded order with FFprobe. The adapter checks the actual file and track against the manifest, then decodes source samples in Chrome. The reviewer displays the synthetic route during the session.

The media adapter owns provenance and decoded sample linkage. The shared measurement core uses its frame index and capture mapping, so a future qualified Pixel adapter can reuse the same calculator and review journey.

## Consequences

This checkpoint supplies browser workflow and decode evidence for generated media. Production import approval depends on an untouched Pixel 6 original, the independent clock trial, verified frame geometry, and visible cork marks. Test that route with the same sample identity and timing checks. See the [first measurement plan](../plans/first-measurement.md#2-choose-and-prove-an-import-adapter).
