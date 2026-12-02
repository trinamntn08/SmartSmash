# 0009. Use presentation time for automatic active play

## Context

Uploaded recordings have a source-linked MP4 sample index and a native playback clock. Most recordings lack an independently verified capture-time map. Frame cadence may vary, and a cut or missed observation may conceal part of a rally.

## Decision

Anchor visible serve and dead-shuttle estimates to source frames and their integer presentation timestamps, normalized to replay zero. Use a separate accumulator for supported active time. Exclude gaps that the evidence cannot bridge and retain partial boundaries at the first or last supported frame. Release reviewed prefixes progressively. Replay queries that prefix at the displayed frame.

Treat presentation deltas as estimated real time for ordinary, unretimed recordings. An observed repeated-frame cadence during motion withdraws the real-time estimate. Export retains the presentation intervals and records the time basis. The existing MP4 importer rejects unsupported rate edits before replay.

## Consequences

This contract supports variable sample spacing and keeps suspect real durations nullable. Baked speed changes without a detectable cadence can still pass the ordinary-recording assumption. The estimate depends on court selection, player visibility and usable shuttle observations. Boundary confidence values describe the type and strength of evidence. [Measured behavior and limitations](../plans/automatic-active-play.md#verification)
