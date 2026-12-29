# Badminton analysis

The badminton stages use the public API of the [SmartFlow Sandbox bridge](../../flow/README.md). Run `npm ci` from the [SmartSmash root](../../../DEVELOPMENT.md#development) before copying the modules. Copy both `src/analysis/badminton/` and `src/flow/` with the same relative layout, and install the prepared `@smartflow/sdk` package in the consumer as shown by the [portability test](../../../tests/unit/flow-portability.test.ts). Existing consumers of `src/flow/badminton` should update their imports to `src/analysis/badminton`.

The [badminton entry point](index.ts) exports the near-side and full presets, stage catalog, evidence types and replay projection. Implement [BadmintonStageHost](host.ts) for one recording, call `createStageRegistry(() => host)`, then pass the registry, recording context and provenance to `createBadmintonRunner`. The stages call the host for media and inference. Frame alignment, player detection and shuttle detection validate the returned samples against the requested frames. The replay step's ports are listed once in [replay-ports.ts](replay-ports.ts).

The [Windows catalog](../../../scripts/rd/desktop-catalog.ts) builds four shared presets from these stages. Its separate `ffmpeg-court-lines` method samples the recording independently. For a [browser round trip](../../../DEVELOPMENT.md#native-smartflow-editor), choose a shared preset.

For an editor, `analysisFlowCatalog` lists the stage and algorithm titles, ports, parameter defaults, labels and ranges. `analysisConnectionIssue(graph, from, to)` checks the endpoint contracts, port schemas and potential cycle. Apply the engine’s edge limit to the final set of connections after a rewire.

`readBranch(run, nodeId)` reads the outputs from a selected step and its upstream steps. For a replay step it reads the outputs wired directly to that step. Pass `true` as its third argument to include the detector and tracker fed by a selected alignment or detection step. It reports `ambiguous` when several share the selection.

For progressive automatic replay, use [automatic.ts](automatic.ts). Supply an `AutomaticReplayHost` and an update callback to `automaticReplayStages`, register those definitions, and run the `automaticReplay` preset with `createBadmintonRunner`. The consumer owns the recording, models and worker lifetimes.

For progressive detection in an editable workflow, implement `detectPlayersStream` and publish ordered alignment batches from `prepareFrames`. Pass `{ progressivePlayers: true }` to `createStageRegistry` as its second argument and enable `streaming` in the runner options. Both detector algorithms verify each batch against their connected frame plan.

To track players as detections arrive, implement `openPlayerTracker(court, startUs)` and enable `progressiveTracking` in the registry options. The stage feeds each new aligned sample to the tracker once. Its snapshots expose identities through the frames the tracker has processed. The replay step previews evidence from its connected inputs and finalizes when those inputs settle.

When updating an existing copy of this module, rename the badminton runner import from `createFlowRunner` to `createBadmintonRunner`. A custom `BadmintonStageHost.detectContacts` now receives the shuttle flight, tracked players and audio transients. Use the scale from your host's shuttle detector if contact analysis needs it.
