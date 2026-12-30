# Badminton video analysis flow

## Outcome

An analyst opens one recording, runs a graph of badminton analysis steps, and inspects the results against the source video. They can replace one algorithm or edit its parameters, rerun the dependent steps, and compare the two runs with the recording and all other settings held fixed. A validated graph can later supply SmartSmash’s automatic replay as soon as the player opens a recording. The player supplies one file, as specified in the [product goals](../../GOALS.md) and [automatic analysis decision](../decisions/0007-automate-analysis-from-one-recording.md).

### Repository baselines

| Checkout inspected | Git state on 1 December 2026 | Use in this plan |
| --- | --- | --- |
| SmartSmash, `D:/dev/projects/SmartSmash` | Clean `rd/local-experiments` at `0a7d2c96eeed12b408f79259729b34cf71c8bf55`, matching its tracking ref and the remote branch. | Source of the current checkout’s behavior. [Status](../status.md) · [Architecture](../architecture.md) · [Algorithm contracts](../algorithms.md) |
| SmartSmash, `origin/main` | `483b85356caae94c4587df14b529eeed7305478a`, 19 commits ahead of the checkout and containing it. Inspected with `git show` and checked against the remote ref. | Recommended implementation starting point after checking the latest `main`. It contains court-guided net evidence, the newer native replay bridge, and replay, court and player scorers. |
| SmartFlow, `D:/dev/projects/SmartFlow` | Clean `main` at `45dd6fdb523f199e0767ac7dbcdee88d2695b8a1`, five commits ahead of its local tracking ref. | Read-only design reference. SmartFlow paths below are relative to that checkout. |

### What to take from SmartFlow

| Reference | What the source does | SmartSmash adaptation |
| --- | --- | --- |
| `packages/core/src/index.ts`, `GraphDocument`, `NodeDocument`, `ConnectionDocument`, `parseProject` | Stores semantic nodes and port connections separately from workspace state. Checks transport structure and retains unresolved extension content for later diagnostics. | Store a small versioned graph and keep panel state, the recording handle and transient results outside it. Report unresolved runnable contracts against their node IDs. |
| `packages/extension-sdk/src/index.ts` and `registry.ts`, `NodeDefinition`, `PortDefinition`, `ExtensionRegistry`, `validateParameter` | Registers bundled types and nodes with capabilities, typed input and output ports, parameter defaults and constraints, and explicit migration declarations. | Use an explicit registry of built-in node types and compatible algorithms. Give the node and its algorithm independent versions so its connections survive a variant swap. Validate data at host boundaries. |
| `packages/runtime/src/index.ts`, `compileGraph`, `runGraph`, `RunGate`, and `apps/web/src/execution.worker.ts` | Validates versions, parameters, endpoints, type compatibility, input cardinality and cycles. Runs in topological order, clones values, reports node state and timing, and cooperatively cancels. Its worker client gates progress and results by run, graph and revision. A thrown error stops this preview run and yields an empty output map. | Adapt validation, node timing and stale-publication guards. Retain successful independent artifacts when one branch fails. Pass frame references through ports and keep pixel data in the host. SmartSmash owns selective recomputation. |
| SmartFlow `docs/architecture/modules/execution.md`, `native/app/pipeline/PipelineExecution.*`, `DependencyScheduler.*`, `ExecutionProgress.cpp`, `native/app/workspace/ExecutionController.cpp`, `native/sdk/ExecutionPolicy.h` and `NodeWork.h` | The separate C++17/Qt6 runtime snapshots submissions, runs ready work in a bounded pool, supports exclusive resources and cooperative cancellation, clones mutable legacy payloads, and skips failed consumers while independent branches can finish. Qt publication checks revision and request generation. | Adopt these ownership and scheduling rules as demand grows. Start with one heavy analysis job at a time. Use measured decoder and inference budgets before running video branches concurrently. |

Implement the needed contracts in SmartSmash. SmartFlow’s `README.md` and `CONTRIBUTING.md` record that a project distribution license has yet to be selected. Its three TypeScript package manifests are private `0.0.0` workspace packages with source entry points and internal dependencies. The browser runtime is a provisional preview. Vendoring it would bring its project format, component semantics and upgrade burden. The native implementation also carries Qt and legacy data and factory dependencies. The value here is in the reviewed design patterns. Any future source sharing would need an explicit reuse grant, a stable interface and evidence that maintaining the shared code costs less than keeping this small runner local.

### What SmartSmash can wrap

The current path is `App` → `useRecordingImport` → `loadRecording` → `PresentationReviewMedia` → `AutomaticCourtWorkspace`. The workspace calls `detectCourt`, then starts `trackPlayers` and `analyzeActivePlay` independently after court detection. `useRecordingPlayback` and `FrameViewer` use native video for playback and the indexed reader for exact paused inspection. Keep this separation in the flow. [Import](../../src/review/useRecordingImport.ts) · [Media dispatch](../../src/media/recording.ts) · [Workspace](../../src/review/AutomaticCourtWorkspace.tsx) · [Playback decision](../decisions/0008-use-native-video-for-recording-playback.md)

| Stage | Existing entry point and coupling | Flow boundary |
| --- | --- | --- |
| Recording and samples | `openPresentationAvcSource` indexes source samples, hashes the clip and checks AVC, geometry and timing. `scanAvc` reopens the input, picks samples by PTS, decodes in sample order and closes each decoded frame after its callback. [AVC source](../../src/media/avc-source.ts) · [Scanner](../../src/media/scan-avc.ts) | Reuse the index, extract sample selection and allow the analysis host to reuse its opened source across scans. Frame lists are explicit inputs to algorithms. |
| Court and alignment | `detectCourt` picks up to 13 evenly distributed indexed frames and invokes `findActiveCourt` through a worker. `createCourtFrameAligner` evaluates the fallback fit’s line probes and returns a small source-pixel offset or `null`. The aligner has sequential state. [Detection](../../src/analysis/court/detect-court.ts) · [Fitter](../../src/analysis/court/find-active-court.ts) · [Alignment](../../src/analysis/court/court-alignment.ts) | Wrap the fitter first. Record the sampled source frames, fitted floor and frame alignment outcomes. Share the prepared evidence between detector runs. |
| Net | The checkout’s `player-tracking.worker.ts` projects `doublesCourt.lengthM / 2` and `RallyOverlays` draws the centre line on the map. At the inspected `origin/main`, `src/analysis/court/court-net.ts` contains `findCourtNet`, which looks for both posts and tape in luminance using a fitted floor transform. `findActiveCourt` calls it and carries optional image points and `netY`. `estimateCourtNet` supplies a projected estimate for the native viewer. [Checkout tracker](../../src/analysis/players/player-tracking.worker.ts) · [Checkout overlay](../../src/review/RallyOverlays.tsx) | `main` has a separable function that detects **court-guided image evidence**. It runs inside the court fit and requires that fit. Preserve its optional `netY` and distinguish observed, estimated and unavailable. A separate runnable node can wrap it after the first milestone. |
| Player detection and tracking | `player-tracking.worker.ts` combines decoding, near-half crop, EfficientDet inference, floor projection, appearance features, cut detection, alignment, `createPlayerTracker` and progressive snapshots. `PlayerIdentityMatcher` already has an injection point. On `main`, `createPlayerTracker` accepts `netY`. The convenience `assemblePlayerTracks` takes a matcher factory and uses the default cutoff. [Worker](../../src/analysis/players/player-tracking.worker.ts) · [Track assembly](../../src/analysis/players/assemble-player-tracks.ts) · [Identity matcher](../../src/analysis/players/player-identity.ts) | Extract frame-level boxes with explicit frame references. Adapt to `PlayerDetectionFrame` and use `createPlayerTracker` with the frozen cutoff, a fresh matcher and the existing gap and movement policy. Keep feature extraction in the pixel-processing stage. |
| Shuttle, contacts and rallies | `active-play.worker.ts` has its own ~32 ms video scan, full-court player inference on a ~220 ms cadence, alignment, cut and repeated-motion checks, and optional AAC transients. `createShuttleEvidence` couples moving-component generation, flight association and launch/landing evidence. `returnContact` and `buildContactAnalysis` use that evidence. `createActivePlayAccumulator` is already a reusable observation consumer. [Worker](../../src/analysis/rally/active-play.worker.ts) · [Shuttle evidence](../../src/analysis/rally/shuttle-flight.ts) · [Contacts](../../src/analysis/rally/contact-evidence.ts) · [Rally accumulator](../../src/analysis/rally/active-play.ts) | Wrap the current active-play facade as an experimental reference first. Capture behavior fixtures before extracting candidate and trajectory series. Preserve the active-play branch’s full-court coverage and sampling cadence. |
| Replay and speed | `playerMovementAt`, `activePlayAt`, `shotCountAt`, `recordingSpeedIndex` and `speedAt` supply timeline queries. `AutomaticCourtWorkspace` writes source-linked intervals and contacts to JSON. [Movement](../../src/analysis/players/player-movement.ts) · [Replay measurements](../../src/analysis/rally/replay-measurements.ts) · [Speed contract](../decisions/0001-first-smash-metric.md) | Build a replay adapter and preserve existing quality gates. Flight-plane reconstruction, verified capture timing, contact evidence and an independent physical reference remain separate work. |

## Scope and acceptance criteria

**First milestone.** Run an opt-in comparison in desktop Chrome from the normal **Load local file** entry point. Use the existing browser decode, model and court fit. Select one of two `player.detect` implementations, inspect the court, person boxes and near-side tracks at source frames, and save reproducible A/B evidence. Deliver a checked-in graph preset and file schema. The preset is sufficient to connect the first flow. The UI needs an algorithm picker, Run, Cancel, a way to pin the completed A run and toggle A/B on one playhead, per-node status, and an export. Keyboard operation and explicit pending, gap and unavailable states are part of the checkpoint.

- Use `dataset/aTuan.mp4` as the first real recording where available. FFprobe identified the local file as AVC, 1024 × 576, 2,079 frames and 69.3 seconds. Its bytes match the existing local court and player label files. A clean checkout can use an authorized equivalent rear-view recording plus the generated controls. Require usable court geometry and tracked near-side positions in at least one of the two runs. Keep a withheld result and its reason in the comparison if the other run cannot track.
- Run A with the existing near-half ROI policy. Run B with full-frame inference using the same model. Keep the graph connections, sampling plan, court result, alignment/cut evidence, near-half cutoff and tracking configuration fixed. Show cache hits for source, plan, fit and alignment and fresh results for detection, tracking and replay. A second same-variant run should reuse all completed artifacts. Record court-fit, decode and inference counts alongside wall time.
- Seek to an exact sampled frame and see an aligned court overlay and the selected run’s boxes. Show raw boxes only on their source frames. Between player samples, use the existing replay aligner for presentation-only court overlays and the movement interpolation and coverage rules for track positions. Label the frame timestamp, missing evidence, and which run is displayed. Withheld geometry, aborted runs and a switched recording must clear obsolete overlays.
- On a generated no-court control, keep playback usable and report downstream prerequisites as unavailable. Exercise cancellation and a fast recording switch during inference. Export only source-linked completed artifacts and their explicit coverage ranges. Keep all comparison results marked as development evidence.

### Concrete graph

Solid arrows are required evidence for the receiving step or mode. Dotted arrows are optional evidence or graph branches. The highlighted subgraph is the first milestone. A replay run can still play video and display a supported subset when an analysis input is unavailable.

```mermaid
flowchart LR
    subgraph M1[First milestone]
      direction LR
      REC[Recording input] --> SAMPLE[Frame sampling plan]
      SAMPLE --> COURT[Court fit]
      SAMPLE --> ALIGN[Frame alignment and cuts]
      COURT --> ALIGN
      SAMPLE --> PD[Player detection A or B]
      COURT --> PD
      ALIGN --> PD
      PD --> PT[Near-side player tracking]
      COURT --> PT
      REC --> REPLAY[Replay output and overlays]
      COURT -.-> REPLAY
      ALIGN -.-> REPLAY
      PD -.-> REPLAY
      PT -.-> REPLAY
    end
    COURT --> NET[Observed net evidence]
    SAMPLE --> NET
    NET -.-> PD
    NET -.-> PT
    NET -.-> REPLAY
    SAMPLE --> SD[Shuttle candidate detection]
    COURT --> SD
    ALIGN --> SD
    SD --> ST[Shuttle tracking]
    PD -.-> ST
    ST --> CONTACT[Contact candidates]
    PT -.-> CONTACT
    REC -.-> AUDIO[AAC transient evidence]
    AUDIO -.-> CONTACT
    ST --> RALLY[Rally segmentation]
    CONTACT -.-> RALLY
    RALLY -.-> REPLAY
    CONTACT -.-> REPLAY
```

The player and shuttle branches can run independently through candidate detection after the fit and common alignment, subject to resource limits. A shuttle variant that requires full-court players declares a required input from a separate full-court `player.detect` instance at a compatible cadence. Configure its upstream alignment evidence at the cadence the variant needs. An optional edge can corroborate an estimate or improve coverage. For example, audio can support a visible boundary under the current active-play policy. A later contact/rally composition derives contact candidates before segmenting rallies, then qualifies or assigns candidate events against the supported intervals at replay. This order preserves the existing contact-in-play rule in an acyclic graph. [Observation flow](../../src/analysis/rally/active-play.worker.ts) · [Contact rules](automatic-replay-measurements.md#scope-and-acceptance-criteria)

### Decisions and evidence needed

| Decision | Tradeoff and recommendation | Evidence to collect |
| --- | --- | --- |
| First host | Desktop Chrome in the existing dev app supplies the same frame reader, worker model and source clock as browser replay. The native viewer is faster for informal inspection and supports more codecs, with a second decode and display clock. Start with the dev-only Chrome route. | Prove same-frame overlays on sampled frames, exact paused seeks and normal playback during work. On `main`, reuse the loopback Chrome bridge later if native flow inspection is useful. |
| Algorithm A/B | Compare the production-shaped ROI with a full-frame path using the same EfficientDet model. This isolates image context and scale and avoids a new model runtime. More distinct backends can later test model families at higher integration cost. | Verify A against the unmodified worker with pinned input and matcher. Inspect B’s raw candidate differences and report any change in downstream track quality. |
| Net evidence | Keeping `main`’s existing net computation inside the first court wrapper preserves the effective near-side cutoff. A standalone net node makes provenance and substitution clearer and needs a stable contract for image evidence, projected geometry and optional consumption. | Confirm no behavior drift on dark lines with an estimated/no observed net and on a clip with detected tape and posts. Label posts, tape, visibility and ambiguous cases before changing the cutoff policy. |
| Execution and storage | A session cache of compact artifacts gets selective reruns without retaining video frames or introducing disk cache policies. One analysis worker bounds heavyweight work. Re-decode selected frames for each pixel-consuming variation. | Record scan counts, bytes, model initialization and dropped frames. Consider shared decode/fan-out only if paired runs or concurrent branches justify its complexity. |
| Graph authoring | A versioned preset and a node inspector cover one topology with replaceable algorithms. A canvas adds edge-editing, persistence, accessibility and diagnostics work. | Add a visual editor when users regularly build different topologies, such as independent pose/shuttle branches and fusion nodes, and need to reconnect ports, save and reopen the graph, and see validation errors in context. |

## Steps and dependencies

### Module layout and ownership

The layout below was the original design. The [portable engine](../../src/flow/README.md) runs the [badminton stages](../../src/analysis/badminton/README.md).

| Proposed path | Responsibility |
| --- | --- |
| `src/analysis/flow/` | `contracts.ts`, `registry.ts`, `validate-flow.ts`, `run-flow.ts` and `presets/near-side-v1.ts`. Store the graph and its contracts, validate it, schedule nodes and cache compact artifacts. The runner receives a registry and host services and imports no React, DOM decoder, Python or concrete algorithm. |
| `src/analysis/court/`, `src/analysis/players/`, `src/analysis/rally/` | Keep algorithms and result adapters with their domains. Extract `player-detection.ts` and `player-detection.worker.ts` from the worker behavior alongside the existing app route. Put pixel math, crop transforms, tracker configuration and replay-eligibility rules here or in the relevant existing domain files. [Module decision](../decisions/0010-organize-recording-analysis.md) |
| `src/media/` and `src/analysis/flow/browser/` | Extract explicit selection and opened-source support in `scan-avc.ts`. The browser composition registers algorithms, owns the media/worker lifecycle and resolves frame references. `player-frame-evidence` can run alignment and cuts in the same worker session as detection, in a separate pass. |
| `src/review/` | A dev-only `AnalysisFlowWorkspace.tsx` and a hook for run/recording state. Reuse `FrameViewer` and `useRecordingPlayback`. `App.tsx` selects the workspace for local presentation recordings in opt-in development mode. Later the production `AutomaticCourtWorkspace` consumes a replay result adapter. |
| `scripts/` and `scripts/rd/` | A comparison scorer adapts exported track artifacts to the existing replay scoring contract. Native and offline integrations stay in their adapters, using versioned requests and the same result schemas. Raw fixtures and per-clip reports stay in ignored local paths. |

When implementing, assign the UI files and interaction verification to a `developer` using the [UI instructions](../agents/project.md#ui), as required by the [repository instructions](../../AGENTS.md). Establish ports, result schemas and worker messages first so the UI can build against a deterministic runner fixture. The primary agent owns shared contracts, dependency manifests and integration. Record durable decisions and link the plan from [status](../status.md) when implementation starts. Use the [planning convention](../../PLANS.md) for subsequent checkpoints.

### Node and algorithm contracts

A graph is a data document. The node instance ID identifies an endpoint in one graph. The type ID and contract version define its meaning and stable port names. The algorithm ID and exact implementation version select executable code registered against that contract. A schema ID includes its version. Change a port’s units or interpretation by advancing the contract/schema version and adding an explicit migration when needed. A variant swap only changes `algorithm` and its own parameter object. Persist fully resolved parameters in run manifests so a changed default never alters a past comparison.

The interfaces below illustrate the stored graph and runtime registry. A `V1Ports` type map ties schema IDs to payload types. For example, the detector’s `frames`, `court` and `evidence` inputs resolve to `frame-plan@1`, `court-fit@1` and `frame-evidence@1`. Input names marked optional may be unbound or may receive an unavailable dependency. An algorithm receives typed values and optional-edge diagnostics. Expected analysis abstentions use the result union. The runner converts a thrown fault to an execution error with the node and phase attached.

```ts
type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }
type FlowParameters = Readonly<Record<string, Json>>
type VersionRef = Readonly<{ id: string; version: number }>
type Endpoint = Readonly<{ node: string; port: string }>

interface FlowNode {
  readonly id: string
  readonly contract: VersionRef
  readonly algorithm: VersionRef
  readonly params: FlowParameters
}
interface FlowGraph {
  readonly schemaVersion: 1
  readonly id: string
  readonly nodes: readonly FlowNode[]
  readonly edges: readonly Readonly<{ from: Endpoint; to: Endpoint }>[]
}
interface PortSpec {
  readonly schema: string
  readonly required: boolean
}
type PortValues<Ports extends Record<string, PortSpec>, Schemas> = {
  readonly [Name in keyof Ports as Ports[Name]['required'] extends true ? Name : never]:
    Schemas[Ports[Name]['schema'] & keyof Schemas]
} & {
  readonly [Name in keyof Ports as Ports[Name]['required'] extends true ? never : Name]?:
    Schemas[Ports[Name]['schema'] & keyof Schemas]
}
interface NodeContract {
  readonly ref: VersionRef
  readonly inputs: Readonly<Record<string, PortSpec>>
  readonly outputs: Readonly<Record<string, PortSpec>>
}
interface FlowAlgorithm<Inputs, Outputs, P extends FlowParameters> {
  readonly ref: VersionRef
  readonly contract: VersionRef
  readonly hosts: readonly ('browser-worker' | 'local-process')[]
  readonly parseParams: (input: unknown) => P
  readonly run: (inputs: Readonly<Inputs>, params: P, context: RunContext) => Promise<Outcome<Outputs>>
}
interface RunContext {
  readonly signal: AbortSignal
  reportProgress(done: number, total: number | null, phase: string): void
}
interface FrameRef {
  readonly frameId: string
  readonly ordinal: number
  readonly presentationIndex: number
  readonly presentationUs: number
}
interface Coverage {
  readonly reviewedThrough: FrameRef | null
  readonly gaps: readonly Readonly<{ first: FrameRef; last: FrameRef; reason: string }>[]
}
type Outcome<T> =
  | { readonly status: 'ok'; readonly value: T; readonly coverage?: Coverage }
  | { readonly status: 'insufficient-evidence'; readonly reason: string; readonly coverage?: Coverage }
  | { readonly status: 'unsupported-input'; readonly reason: string }
  | { readonly status: 'execution-error'; readonly code: string; readonly retryable: boolean }
```

The host binds the open recording to `recording.input` and exposes narrow frame services to pixel-consuming algorithms. The runner owns schedule states such as `blocked`, `cancelled` and `reused`. A consumer reports a blocked required input with the upstream reason. Optional ports can yield absence with diagnostics. Use stable reason codes such as `ambiguous-court`, `alignment-lost`, `unsupported-codec`, `model-init-failed` and `invalid-output`. Translate them to user-facing text at the host. Keep each node’s own confidence semantics, including model score, heuristic evidence strength and track coverage. A detector's `[0,1]` score is model-specific. Use independent labels and the replay policy for cross-variant quality and qualification. Reserve `[]` for a frame that was evaluated with zero detections. Represent unobserved, cut or alignment-failed frames explicitly.

| Scope | V1 result and validation |
| --- | --- |
| Recording and frames | `recording@1` contains `sourceSha256`, track ID, byte length, framing ID, dimensions, codec, `timeBase` and `playbackOffsetUs`. `frame-plan@1` contains that identity and ordered frame lists by consumer role. Reuse `sourceFrameId(clip, ordinal)` and `IndexedFrame`. `ordinal` is the original sample ordinal, `presentationIndex` is the zero-based visible-frame position, and a displayed frame number is `presentationIndex + 1`. Times are integer µs on normalized video PTS. Keep original PTS ticks and track time base in the indexed manifest. Decode timestamps and native playback offset stay in the media adapter. [Index contracts](../../src/measurement/contracts.ts) · [Playback clock](../../src/media/presentation-clock.ts) |
| Geometry | `court-fit@1` carries both ordered corners and line segments in fitted reference-image pixels, a floor homography, evidence frame IDs, optional alignment probes and baseline net evidence. `frame-evidence@1` carries each player sample’s source alignment offset, cut/discontinuity flag and alignment status. Source pixels are on the oriented full frame with top-left origin, rightward x and downward y. Store crop/resize transforms and convert box edges to this space before comparison. Subtract the frame offset to enter the fitted reference image, then project a grounded foot point onto the floor. Add the offset to fitted-space overlays before drawing them. [Source geometry](../../src/media/source-geometry.ts) · [Floor definition](../../src/analysis/court/court-geometry.ts) |
| Players | `player-detections@1` is an ordered series of frame refs with status and candidates. A candidate carries a full-source pixel box, foot and optional head points, class, score, eligibility for near-side tracking and nullable appearance cues. Clip or reject invalid extents consistently and check that all coordinates are finite. `player-tracks@1` wraps `TrackedPlayers` with linked mark endpoints, supported ranges, gaps and run-local track IDs. Attach source `frameId`s to projected marks via the exact unique PTS index when a legacy view retains only time. A track ID in A and the same number in B establish no identity correspondence. Floor positions use metres, with origin at near-left, x across 6.1 m and y along 13.4 m. [Track assembly](../../src/analysis/players/assemble-player-tracks.ts) · [Movement](../../src/analysis/players/player-movement.ts) |
| Later results | `net-evidence@1` describes observed image points, optional floor cutoff and evidence from its source frames, with projected estimates marked explicitly. Shuttle candidates and trajectories retain source pixel centres or blur extents, observation versus inference, frame identity, temporal support and breaks. Contact and rally artifacts link boundary frames, integer µs, plausible brackets, evidence and unknown ranges. Preserve `development`/`qualified` at the replay layer. A floor transform applies to grounded positions. Airborne shuttle distance and speed need their own validated flight geometry and capture clock. [Active-play contract](../../src/analysis/rally/active-play.ts) · [Time basis](../decisions/0009-use-presentation-time-for-automatic-active-play.md) |

Use the following preset structure in a TypeScript module. Each connected input has one producer. Validate `periodUs` as a positive integer, `scoreThreshold` in `[0,1]` and `maxResults` as an integer within the supported model limit. Reject unknown keys and nonfinite values. The `near-side-identity@1` algorithm sets the tracking defaults. Record the resolved tuning and movement policy in the manifest.

```ts
const nearSideFlow: FlowGraph = {
  schemaVersion: 1,
  id: 'near-side-comparison',
  nodes: [
    { id: 'recording', contract: { id: 'recording.input', version: 1 }, algorithm: { id: 'local-avc', version: 1 }, params: {} },
    { id: 'samples', contract: { id: 'frames.plan', version: 1 }, algorithm: { id: 'court-and-player-samples', version: 1 }, params: { periodUs: 166667 } },
    { id: 'court', contract: { id: 'court.fit', version: 1 }, algorithm: { id: 'active-court-lines', version: 1 }, params: {} },
    { id: 'alignment', contract: { id: 'frames.prepare', version: 1 }, algorithm: { id: 'court-offset-and-cuts', version: 1 }, params: { cutPeriodUs: 66000 } },
    { id: 'people', contract: { id: 'player.detect', version: 1 }, algorithm: { id: 'efficientdet-near-crop', version: 1 }, params: { scoreThreshold: 0.28, maxResults: 5 } },
    { id: 'tracks', contract: { id: 'player.track', version: 1 }, algorithm: { id: 'near-side-identity', version: 1 }, params: {} },
    { id: 'replay', contract: { id: 'replay.output', version: 1 }, algorithm: { id: 'near-side-overlays', version: 1 }, params: {} },
  ],
  edges: [
    { from: { node: 'recording', port: 'source' }, to: { node: 'samples', port: 'source' } },
    { from: { node: 'samples', port: 'plan' }, to: { node: 'court', port: 'frames' } },
    { from: { node: 'samples', port: 'plan' }, to: { node: 'alignment', port: 'frames' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'alignment', port: 'court' } },
    { from: { node: 'samples', port: 'plan' }, to: { node: 'people', port: 'frames' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'people', port: 'court' } },
    { from: { node: 'alignment', port: 'evidence' }, to: { node: 'people', port: 'evidence' } },
    { from: { node: 'people', port: 'detections' }, to: { node: 'tracks', port: 'detections' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'tracks', port: 'court' } },
    { from: { node: 'recording', port: 'source' }, to: { node: 'replay', port: 'source' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'replay', port: 'court' } },
    { from: { node: 'alignment', port: 'evidence' }, to: { node: 'replay', port: 'alignment' } },
    { from: { node: 'people', port: 'detections' }, to: { node: 'replay', port: 'detections' } },
    { from: { node: 'tracks', port: 'tracks' }, to: { node: 'replay', port: 'tracks' } },
  ],
}
```

### Execution and reruns

1. **Validate and snapshot.** Decode bounded JSON and validate shape, uniqueness, recognized versions, host capability, port existence, compatible schemas, producer cardinality, required inputs and acyclicity. Check output schemas and source/frame membership before caching. Keep immutable requested and resolved configurations plus node-specific diagnostics. Reject an invalid graph before starting analysis. A loaded graph with unknown node or algorithm versions can be retained as a document for diagnosis. Require explicit migration for execution.
2. **Order dependencies.** Build forward and reverse adjacency and use a stable topological order. M1 can await one ready node at a time. An optional connected input still orders its consumer after the producer reaches a terminal state. Unsupported or insufficient required evidence blocks its dependents, while optional consumers and independent branches can still finish. Keep one heavy video/inference job per browser analysis session until profiling supports more. Native playback remains independently driven by the media element.
3. **Publish progress and cancel cleanly.** Each message carries recording session ID, graph revision, run ID and node ID. Report phase, counts where known, elapsed and node durations, and a reviewed-through frame for any progressive result. Coalesce UI updates. On cancel, revision change or file replacement, reject old messages immediately, abort I/O, stop queuing work and drain or terminate the worker. Check cancellation between frames and terminate the worker if synchronous inference is still running. Recreate an aborted worker before retry and retain completed compact outputs from the last accepted generation. Closing the recording releases its source and cache. M1 can publish artifact overlays on node completion. Product rollout needs progressive finalized prefixes.
4. **Own pixels in the host.** Share the opened AVC sample table and decoder config for alignment and variant passes within one worker session. Keep the indexed display worker independent initially. Refactor the inner scan so the old `scanAvc` wrapper still works for current callers and a new caller can pass the opened source and exact selected frame IDs. Keep sample-order decode and presentation-order delivery. Borrow each `VideoFrame` synchronously and close it in `finally`. Transfer only explicitly owned resources when crossing workers and close any clone in the receiver. Keep the current bounded decoder queue, reuse scratch canvases and buffers, and bound retained artifacts by size and clip session. A 1920 × 1080 RGBA frame alone is about 8 MiB. Keep no full-clip pixel arrays. Record inspected and inferred frame counts, scan count and peak owned buffer bytes. Later, share a sequential decode stream only with backpressure, consumer isolation and per-host profiling.
5. **Invalidate by artifact identity.** Key each entry by schema and contract version, node implementation and model identity, canonical resolved parameters, ordered input artifact identities by port, and applicable sampling, decode and backend provenance. Bind source artifacts to SHA-256, track and framing. Include the missing/failed marker for an optional input in the dependent run record. Do not retain runtime failures or results computed after an obsolete generation. Reuse validated completed artifacts from earlier accepted runs by key. A change to `people.algorithm` invalidates `people → tracks → replay`, while a tracker-only change reuses detections. A sample-plan change invalidates its consumers, including the court fit if its sample list changed. M1 may conservatively key by the entire plan, then split per-role outputs if profiling warrants it. Preserve pinned A as an explicitly selected comparison when it matches the open source. Neither cancelled nor progressive artifacts satisfy a final cache lookup.
6. **Keep local processes explicit.** If introducing a local YOLO or FFmpeg adapter, pass input with an explicit local file or frame contract, argument arrays and versioned structured messages. Validate source identity, frame time, model digest and output schema. Keep video and reports local and bound decode queues, stdout and RAM. Close the bridge and its children on cancellation. Existing `scanAvc` and R&D paths have different sample ownership and clocks. Verify mappings before combining their artifacts. A remote executor, persistent content cache, graph components, streaming across arbitrary branches and dynamic plugin loading can wait.

### Ordered milestones

| Milestone | Work and dependencies | Acceptance and handoff |
| --- | --- | --- |
| **1. One real recording and two player detectors** | Use the recent `main` baseline. Add the preset, registry, validator and session runner. Extract sample selection from `detectCourt` and `scanAvc` without changing current callers. Implement browser adapters and a dev workspace with the normal import and exact review clock. Save A/B artifacts with the detector substitution and provide tracking-score export/adaptation. | See the first-milestone criteria and recipe below. Hand off the preset version, artifact schema, real-clip manifest, side-by-side scores and node invocations, and any A-parity difference. Keep the experiment in the development path. |
| **2. Establish independent evidence and a native comparison option** | Extend the pilot box and track scoring to a larger set of reviewed frames. Double-review labels, add a measured route and session-disjoint holdout, and benchmark playback and memory. If warranted, adapt `scripts/rd/replay-browser.ts`, `replay-cli.mjs`, `rd_analysis.py` and `viewer.py` to view the same artifact contract. | Report detector and track metrics with denominators, unknowns, and paired deltas. Native projection is accepted after clip hash, frame mapping and geometry agree for sampled images. Keep the browser display available for exact inspection. Hand off the label manifest, candidate claims and performance limits. |
| **3. Expose net, shuttle, contacts and rallies as stages** | Wrap `findCourtNet` with the pinned fitter as its required geometry input. Add shuttle candidate and trajectory contracts, then expose contact and rally stages around the existing accumulator. Keep the combined active-play worker as a reference until new edges reproduce supported behavior. Use separate full-court evidence and shuttle cadence where needed. | Run controlled, no-court, occlusion, audio-missing, cut and retimed fixtures. Run real source-linked labels and existing event scorers. Preserve partial intervals, gaps and reviewed prefixes. Hand off node-specific error and coverage reports, plus any unsupported modes. |
| **4. Promote a qualified preset to replay** | Bind a trusted preset in `AutomaticCourtWorkspace` and pass adapted `AutomaticCourtResult`, `TrackedPlayers`, `ActivePlayAnalysis` and qualified replay views into existing timeline queries. Progressively replace a stage only after equivalence and performance checks. Android consumes the same local build if decoding and memory checks pass. | One file starts analysis and playback on both hosts. Exact paused seek, progressive overlays, distances, unavailable states and export follow the existing replay behavior and measurement rules. Verify a real Android device with the system picker, WebCodecs, offline operation, memory, close/reopen and export. Hand off a versioned preset with an explicit product qualification record. |
| **5. Author graphs visually when warranted** | Use the same graph document and validation API. Add a port editor, algorithm controls, source-linked inspector and save/reopen only after users need multiple topologies. | Round-trip a branching graph, reject incompatible ports/cycles in context, reproduce an exported comparison, and keep graph layout independent of semantic cache keys. |

### Milestone 1 implementation recipe

1. Capture the unmodified replay baseline with `benchmark-replay.mjs` and retain its source hash, displayed court fit, track observations and build/model hashes. Implement `active-court-lines` around the existing fitter using the same 13 midpoint samples as `detectCourt`, resize and centre color sample. Follow `scanAvc` by selecting the first frame at or after each 166,667 µs target and including the final visible frame. Record the exact selected IDs. Inspect cut evidence with `detectVideoCuts` on selected frames and at the existing ~66,000 µs cadence between them. Compute `createCourtFrameAligner` offsets in presentation order once. A failed alignment marks that sample unavailable and starts a break before the next usable tracking sample.
2. Implement `efficientdet-near-crop@1` with the current ROI around the near-half corners and the existing 1024 px long-edge cap. Implement `efficientdet-full-frame@1` with the entire oriented frame and the same cap. Use the same pinned `efficientdet_lite0_int8.tflite`, MediaPipe runtime, `IMAGE` mode, person allowlist, `0.28` threshold and `maxResults: 5`. Keep the actual crop and size in provenance. Normalize each output box into source pixels, then apply common near-half eligibility and appearance rules using the frozen reference ROI and court transform. Preserve the existing A crop-edge and minimum-height checks, and apply their source-equivalent policy to both inputs before track assembly. Keep valid pre-association boxes for scoring. Reuse `readPlayerAppearance` with the same feature image policy for both variants. An out-of-bounds feature patch can yield a missing appearance cue. [Model version and digest](../../scripts/prepare-player-model.mjs)
3. Adapt eligible boxes to `PlayerDetectionFrame` with the same ground point, head point, offset, confidence and cut policy. Use `createPlayerTracker` with the same matcher settings and `netY ?? courtMidpointY` as `main`. Give each run a fresh tracker and identity state. Preserve the existing minimum observations, coverage gates, and distance exclusions across gaps. Check A against the original worker’s positions, breaks, counts and coverage. Capture a focused fixture for any deviation and restore A parity before interpreting A/B results.
4. Expose the R&D workspace under `?analysis=flow` in a dev build. Pause on a source-linked sample to inspect detected boxes, then switch to tracks and move through an ambiguous or missing interval. Pin A, select B, rerun, and toggle the overlay without reopening the file. The report shows the one semantic graph change, reused nodes, processed frames and elapsed time. Use the native viewer on the same local file for a quick visual check when helpful.

### Repeatable evaluation and provenance

**Worked A/B run.** Open `aTuan.mp4`, run the preset with `efficientdet-near-crop@1`, and pin completed A. At the existing annotated presentation frames 60, 90, 120 and 164, inspect the supported track points. For raw boxes, seek to the nearest actual detection samples and label those exact frames separately. Change only `people.algorithm` to `efficientdet-full-frame@1`, then run B. Confirm identical source SHA, sampled frame IDs, court-fit identity, alignment/cut table and resolved tracker settings in both manifests. Switch A/B at the same paused samples. Expect identical upstream keys, distinct detector, track and replay keys, and no court refit. Swap back to A and confirm reuse. Use a fresh cache for a separate cold timing comparison.

| Measure | Scoring method |
| --- | --- |
| Detector quality | Label visible near-side players with boxes on a fixed list of sampled frames before opening model overlays. Record ignore regions, occlusion, absences and overlapping players. Match with one-to-one assignments at IoU ≥ 0.50, maximizing match count then total IoU. Report TP/FP/FN, precision, recall and median IoU, plus foot-point error in source pixels if labeled. Count missed reviewed positives in end-to-end recall and report alignment skips and unsupported frames separately. Keep eligible frames, input thresholds, and ignored regions fixed. Include a reviewed negative or adjacent-court challenge and report false positives by condition. |
| Downstream tracking | Use `scorePlayerMovement` from `main` with the existing independently marked foot points and temporary identities. Report eligible and matched counts, median/p90 pixel error, metres only from independent floor evidence, sampled ID switches, fragmentation, and measured video-time coverage. Count a fragment when a labeled identity resumes after a supported tracking gap in a continuous reviewed interval, with cuts and unknown intervals reported separately. Pair IDs by spatial matches to reference tracks. On a measured route, report signed and absolute distance error with coverage. For unmeasured match footage, report the difference between A/B distances as sensitivity only. |
| Runtime and stability | Record per-node ready/start/end time, decode passes, model setup, inference frames/sec, cache hits, time to first usable overlay and peak owned buffers. Run A then B for the interactive scenario. Run both orders with cold caches and pinned assets for a fair timing comparison, using the existing replay benchmark under the same playback window to check drops and paused seeks. Rerun the same input and configuration and compare canonical evidence independently of wall times. |

Reuse the local files under `.tmp/benchmarks/court-15d2932/` and `.tmp/benchmarks/players-50b55c2/` where present. The dark-lines labels match the local `aTuan.mp4` hash. The player pilot in `origin/main:docs/plans/algorithm-benchmarks.md` had seven labeled foot positions across four frames and the legacy replay matched six. Extend those first-pass annotations with boxes on actual detector samples and dense identity and visibility labels around crossings and occlusion. Measure metre coordinates and route lengths independently of the fitted court. Use `player-tracker.test.ts` for ambiguity and cuts, `automatic-court.test.ts` for fit/alignment and `automatic-court.spec.ts` for real entry and replay behavior on generated fixtures. Use checked-in timing and geometry fixtures for their established measurement contracts. Split real holdout by recording session, keeping all derivatives together. [Identity pilot](near-side-player-identity.md#verification) · [Fixtures](../../tests/fixtures/) · [Replay regression](../../tests/e2e/automatic-court.spec.ts)

For later stages, reuse `benchmark-strokes.mjs`, `rally-benchmark.ts`, `benchmark-active-play.mjs`, the YOLO observations and TrackNet trajectory adapters, and `benchmark-speed.mjs`. The contact scorer checks the reference recording and reviewed ranges. Check hash and range explicitly for the current boundary scorer, which can accept labels without a hash and score boundaries outside reviewed ranges. Existing contact and boundary labels are small pilots. Collect session-disjoint, double-reviewed rally/contact labels, visible shuttle centres or blur extents with negative/occluded ranges, and net post/tape labels. Paired same-shot physical speed still requires independent timing and speed references. [Contact and speed comparisons](automatic-replay-measurements.md#verification) · [Boundary benchmark](automatic-active-play.md#verification)

Export a versioned run manifest with the requested graph, resolved default values, node/schema/implementation versions, asset IDs and SHA-256 hashes, code revision and build identity, source SHA/track/byte length, geometry, playback offset and time base, sampling rules and ordered selected frame references. Record the effective ROI, cut/alignment outcomes, upstream artifact keys and cache hits, run ID, host/browser/backend/decode/runtime versions, timings, evidence coverage and reasons. Include label-set version/digest and scorer settings in the comparison report. Use stable serialization and define deterministic ordering for boxes, observations and matches. Keep video files, local paths and detailed research reports out of Git. [Source linkage](../decisions/0002-source-linked-media-evidence.md)

### Replay and qualification

- The first deployment path is a browser development workspace. In the native Windows viewer, `PersonDetector.detect` and `court-cli.mjs` are already enough to inspect per-frame boxes or rerun a court fitter. At the inspected `origin/main`, `replay-cli.mjs` starts loopback Chrome and `analyzeNativeReplay` reuses browser tracking and active play against a supplied native fit. The bridge checks dimensions and frame count, while the viewer gets OpenCV timing with an FPS fallback. Before using it for exact flow comparisons, verify the frame-to-PTS mapping and surface any mismatch as unavailable. Prefer browser sampling and display for the first scored run. [Checkout R&D decision](../decisions/0011-use-a-native-rd-viewer.md)
- Feed product replay through a trusted, app-selected preset and a replay adapter. Keep the original file picker behavior and show the video immediately. Use `reviewedThrough` and evidence gaps to control overlays while jobs run. Preserve estimated near-side distances and coverage as estimates. Promote contact counts through the existing qualification policy. The documented proposed held-out gate includes ≥95% contact precision and recall at ±67 ms, median error ≤33 ms, ≥90% exact complete-rally counts, p90 boundary error ≤100 ms and ≥80% complete in-scope rally coverage across at least 100 rallies and 500 contacts. The simulated qualified replay verifies display and gating. Qualification for a real recording requires the real-footage evaluation. [Contact and replay gates](automatic-replay-measurements.md#scope-and-acceptance-criteria)
- The same browser bundle is served by Android `MainActivity` through local WebView assets. Keep the system picker and export bridge. Use the built-in browser-capable preset and bundled verified assets with bounded device scheduling. Report unsupported WebCodecs or insufficient geometry through the existing replay states. Verify on a device before enabling a new default there. Speed remains governed by verified exposure timing, metric flight geometry, the 15–45 ms window and paired same-shot references. [Android preview](../decisions/0003-package-the-android-preview.md) · [Speed decision](../decisions/0001-first-smash-metric.md)

## Verification

Planning checks covered Git state and source history in both repositories, the two SmartSmash baselines, the actual code and script entry points, the local pilot clip metadata and the SHA-256 match with existing pilot labels. The relative links and anchors resolved, both TypeScript examples type-checked together, the seven-node preset passed the dependency and producer check, and the Mermaid diagram rendered in Chrome. The checks below are for implementation. Historical runtime results cited here come from their existing verification records.

### Milestone 1 commands and scenarios

**Verified on 1 December 2026.** Desktop Chrome opened the original `aTuan.mp4` through the development picker and exported both runs on the same 417 samples. Of these, 404 had usable alignment. Selecting full frame reused the source, sample plan, court, and alignment, then completed detection, tracking and replay. Both variants produced two tracks. The cropped worker’s final track result matched the unmodified tracker exactly in a separate worker check. Model preparation, playback, cancellation with retry, and recording replacement used same-origin resources. The generated control showed usable playback with court unavailable and player nodes blocked.

| Pilot observation | Near-side crop | Full frame |
| --- | --- | --- |
| Detector stage duration in the Chrome inspector | 47.2 s | 46.8 s |
| First-pass boxes at 3 sampled frames, IoU ≥ 0.50 | 1 true positive, 4 false positives, 4 misses | 3 true positives, 1 false positive, 2 misses |
| Matched foot-position labels | 6 of 7 | 6 of 7 |
| Median and p90 foot-position error | 15.5 px and 29.2 px | 4.8 px and 20.8 px |
| Two video-time track coverages | 28.4% and 53.2% | 59.7% and 67.1% |

The box labels came from the original images before opening the detector overlays. The small pilot has no independent metre coordinates or measured distance. Treat the observed differences as development evidence. The report, labels, screenshots and export pair are in the implementation worktree’s ignored `.tmp/flow-evidence/`. All 160 unit tests, 25 Chrome tests, type checking and the production build passed. The dev-only workspace is split out of the production entry bundle.

A second development recording with a rear-corner view, adjacent court and burned-in overlays was evaluated from `9e722c6`. Both variants evaluated the same 659 frames. Each matched seven of seven boxes at IoU ≥ 0.50 on four sampled frames. The crop variant matched four of eight independently marked foot positions, and full frame matched seven. The median error among matched points was 7.2 px for crop and 8.3 px for full frame. An occluded box was marked as an ignore region. The scores use the visible players as the reference. The burned-in times and measurements supply no benchmark labels. Both exports carried the same verified source fingerprint. These first-pass development labels are stored in the evaluation worktree’s ignored `.tmp/flow-evidence/`.

From the implementation checkout on Windows, use Node.js 24, Chrome, FFmpeg and FFprobe as in the [development guide](../../DEVELOPMENT.md#development). Run `npm.cmd ci` if dependencies need installing.

```powershell
npm.cmd run typecheck
npm.cmd run test:unit
npm.cmd run fixture:browser
npm.cmd exec -- playwright test tests/e2e/automatic-court.spec.ts tests/e2e/media.spec.ts tests/e2e/analysis-flow.spec.ts --workers=1
npm.cmd run build
npm.cmd run dev -- --host 127.0.0.1
```

`analysis-flow.spec.ts` was proposed here and is now part of the Chrome suite. [Flow workspace scenarios](../../tests/e2e/analysis-flow.spec.ts) Use a deterministic stub detector for automatic A/B and race scenarios so assertions concern wiring, publication, exact image identity and cache counts. Add focused graph tests for wrong schema, unknown versions and parameters, missing/duplicate producers, cycles, optional/required abstention, malformed worker results, stale messages, same-variant reuse and tracker-only reruns. Cover nonzero PTS origin, edited or fragmented AVC through existing media fixtures, and a cut between detector samples. Check that normal application entry and production replay continue to work after extracting shared functions.

For the real manual run, open the Vite URL with `?analysis=flow`, load the pilot file, complete A/B at one playhead, export, and record the per-node invocations. Repeat on the no-court control. Cancel during inference and open a different clip, then seek backward and forward. Inspect the first and last indexed frames and a frame with tracking gaps. Record actual A-parity deviations and cross-origin requests, with model assets prepared before the test.

On a baseline containing the `main` benchmark scripts, reuse the existing dark-lines manifest and labels when available. Run from the repository root after the production build. Pick a fresh output directory for each benchmark run.

```powershell
node scripts/benchmark-replay.mjs --manifest .tmp/benchmarks/players-50b55c2/clips.local.json --clip dark-lines --repeat 1 --out .tmp/benchmarks/flow-baseline
node scripts/benchmark-court.mjs --report .tmp/benchmarks/flow-baseline/report.json --clip dark-lines --labels .tmp/benchmarks/court-15d2932/dark-lines-labels.json
node scripts/benchmark-players.mjs --report .tmp/benchmarks/flow-baseline/report.json --clip dark-lines --labels .tmp/benchmarks/players-50b55c2/dark-lines-labels.json
```

Run `node scripts/benchmark-flow.mjs --video CLIP.mp4 --a A.json --b B.json --player-labels LABELS.json --box-labels BOXES.json` to score the exported pair. The scorer rejects mismatched source, frame or configuration evidence, calls `scorePlayerMovement` on both sets of replay observations, and applies the fixed IoU matcher to the pilot box labels. The scorer uses the exact indexed frame and common alignment when evaluating foot labels between detector samples. A pilot box label file with a small reviewed frame set demonstrates the loop. Wider label coverage and second review are milestone 2 work.

For foot-position labels, use the one-based replay frame number (`frameNumber = presentationIndex + 1`) and copy that frame's exact presentation timestamp in microseconds into `timeUs`. Box labels use the `frameId` and exact `timeUs` of a frame in the player detector's sample plan. [Replay frame lookup](../../scripts/rd/flow-review-browser.ts) | [Foot-position scorer](../../scripts/player-benchmark.ts) | [Box scorer](../../scripts/benchmark-flow.mjs)

### Later checkpoints

The graph editor can author and reopen both presets in the development workspace. In the full graph, the `shuttle.detect` node uses the existing bright-component finder on its own selected frame stream. `shuttle.track` independently associates observed candidates and preserves cuts, ambiguity and gaps. That stream has its own 32 ms sampling configuration. The contact variant needs a nearby tracked player and a synchronized audio transient. The rally stage uses presentation-time evidence with unknown boundaries and nullable real duration. The existing active-play worker is available separately as a reference node. Run exports carry a source-code fingerprint, and the detector benchmark requires matching fingerprints for a paired comparison.

The controlled video ran all 13 full-preset nodes in Chrome with the projected net variant. The graph linked 40 observed shuttle points and produced two partial intervals and zero contact candidates. The existing active-play worker still recovered two complete rallies and two development contacts on that control. On `aTuan.mp4`, the full graph completed with 1,399 associated candidate points, 225 partial fragments and zero contacts. The fragmentation and missing contacts keep those experimental stages out of product replay. Real-footage shuttle and boundary accuracy needs independent labels. The 165 unit tests, five focused Chrome graph tests, type checking and production build passed.

Automatic replay uses the trusted preset, which now lives in `src/analysis/badminton/automatic-preset.ts` and is started by the browser adapter in `src/analysis/flow/browser/automatic.ts`. It runs court detection first, then schedules the existing player and active-play workers under the same abortable recording session. The desktop browser can run both branches concurrently. The packaged Android host uses one analysis worker at a time. On the 2,079-frame `aTuan.mp4` recording, the before-and-after production Chrome runs had matching court and player benchmark observations. The rally JSON matched exactly, including all 11 estimated intervals and 10 development contacts. On the controlled fixture, the normal picker still produced two complete intervals and two development contacts. Independent recording tests confirmed native-rate playback, incremental overlays, exact paused seeks and cancellation when the recording was replaced.

Final verification passed type checking, 171 unit tests, 29 serial Chrome tests, production build and APK signature verification. The API 35 Android emulator ran the signed preview in airplane mode, used the native picker to open a 123-frame all-intra derivative of the controlled rally, completed both analysis workers, played the video, and decoded the exact final frame in paused review. Android's system save dialog wrote JSON with the matching source SHA-256, two intervals and two development contacts. Opening the no-court control cleared the prior analysis and withheld the court and rally export. The test identified and verified the packaged model-asset bridge for WebViews that cannot fetch app assets directly from a worker. Local device evidence and exports are in the implementation worktree's ignored `.tmp/flow-evidence/`. Physical handset performance and independent match-accuracy qualification remain open.

| Checkpoint | Verification commands and scenarios |
| --- | --- |
| Evaluation and native | Run `benchmark-replay.mjs` with `--repeat 3` and the court/player scoring commands on each pinned clip. Launch `npm.cmd run rd:viewer -- "<recording.mp4>"`, check exact A/B seek mapping, file replacement, cancellation and unavailable states. If the bridge changes, run `node --check scripts/rd/replay-cli.mjs` and `& .tmp/rd-venv/Scripts/python.exe -m unittest discover -s scripts/rd -p test_replay_map.py`. |
| Rally and contacts | Run `node scripts/benchmark-active-play.mjs --labels BOUNDARIES.json --result RALLIES.json --tolerance-ms 250` and `node scripts/benchmark-strokes.mjs --video CLIP.mp4 --rally-labels CONTACTS.json --contact-export RALLIES.json --tolerance-ms 67`. Check the exact source hash, reviewed coverage, and sparse evidence cases. Use `node scripts/benchmark-strokes.mjs --video CLIP.mp4 --frame-times` for independent labeling. |
| Product replay | Run `npm.cmd run test:e2e`, `npm.cmd run validate:reference` and `npm.cmd run build`. Verify supported browser file/link routes and generated no-court, retiming and verified capture controls. Run `npm.cmd run apk`, install the signed preview on a supported test handset, and verify offline local import, playback, metrics, export and resource cleanup. For qualified speed candidates run `node scripts/benchmark-speed.mjs --pairs PAIRS.json` with independent same-shot pairs and invalid controls. |

## Handoff

Implementation started from `main` at `483b85356caae94c4587df14b529eeed7305478a` on `feat/analysis-flow`. `064741b` established and verified the detector comparison. `9e722c6` added graph authoring and the full research preset. The final integration routes normal playback through a bundled automatic preset and retains existing measurement eligibility. Experimental trajectory, contact and rally variants remain accessible through the development workspace. Further promotion depends on independent, session-disjoint labels, measured player routes, physical speed references and handset performance checks.
