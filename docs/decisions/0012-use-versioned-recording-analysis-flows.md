# 0012. Use versioned recording analysis flows

## Context

Comparing a detector requires freezing the input recording, sampled frames, court geometry, alignment and tracker. Existing automatic replay combines pixel inference and track assembly in a worker. SmartFlow shows how to validate and run typed graph definitions and how to keep run state separate from editing state.

## Options considered

A Windows-only graph host could expose experiments immediately through the R&D viewer. Its OpenCV playback and FFmpeg court samples need to be reconciled with the browser source clock. A browser development workspace can share the actual WebCodecs index, tracker and replay clock. Adopting either SmartFlow runtime would introduce provisional interfaces, separate dependencies and source licensing work.

## Decision

Use a SmartSmash-owned graph schema with explicit contracts, algorithm versions and source-linked artifacts. Start comparisons in desktop Chrome with the existing AVC picker and player assets. Keep pixel ownership in the media and inference workers. Cache validated compact artifacts for the active recording session and use upstream artifact identity to invalidate dependents. Keep the existing capture-time, contact and physical speed qualification rules at the replay boundary.

## Consequences

SmartFlow can overlap alignment with one detector connected to its frame evidence. The two workers scan the recording independently. The detector waits for the alignment of each sampled frame before submitting that frame to its decoder. Player tracking consumes detections incrementally, reusing one identity tracker for the run. Replay derives its current summary from the available results connected to its ports. Both steps can publish provisional, source-linked results without opening another decoder. Only terminal outcomes enter the cache. [Progressive player detection](../plans/progressive-player-detection.md) · [Progressive tracking and replay](../plans/progressive-tracking-replay.md)

The portable engine owns graph validation, scheduling and caching. Keep domain modules outside `src/flow/` so consumers can copy the engine alone. The [badminton module](../../src/analysis/badminton/README.md) owns schema names, presets and replay projection and imports the public engine API. SmartSmash implements their host contracts for browser and packaged replay. An isolated Node consumer compiles and runs the same source tree to verify this dependency direction. [Module entry points](../../src/flow/README.md) · [Portability test](../../tests/unit/flow-portability.test.ts)

Swapping a detector preserves the selected recording, timeline and court evidence. The worker re-decodes pixels for a different inference pass and reuses the parsed source and model. The same flow can be composed by other hosts after capability and frame-mapping checks. Browser comparisons remain development evidence until validated for the intended product use. [Implementation and evidence](../plans/analysis-flow.md)
