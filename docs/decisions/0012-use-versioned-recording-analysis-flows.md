# Use versioned recording analysis flows

## Context

Comparing a detector requires freezing the input recording, sampled frames, court geometry, alignment and tracker. Existing automatic replay combines pixel inference and track assembly in a worker. SmartFlow shows how to validate and run typed graph definitions and how to keep run state separate from editing state.

## Options considered

A Windows-only graph host could expose experiments immediately through the R&D viewer. Its OpenCV playback and FFmpeg court samples need to be reconciled with the browser source clock. A browser development workspace can share the actual WebCodecs index, tracker and replay clock. Adopting either SmartFlow runtime would introduce provisional interfaces, separate dependencies and source licensing work.

## Decision

Use a SmartSmash-owned graph schema with explicit contracts, algorithm versions and source-linked artifacts. Start comparisons in desktop Chrome with the existing AVC picker and player assets. Keep pixel ownership in the media and inference workers. Cache validated compact artifacts for the active recording session and use upstream artifact identity to invalidate dependents. Keep the existing capture-time, contact and physical speed qualification rules at the replay boundary.

## Consequences

Swapping a detector preserves the selected recording, timeline and court evidence. The worker re-decodes pixels for a different inference pass and reuses the parsed source and model. The same flow can be composed by other hosts after capability and frame-mapping checks. Browser comparisons remain development evidence until validated for the intended product use. [Implementation and evidence](../plans/analysis-flow.md)
