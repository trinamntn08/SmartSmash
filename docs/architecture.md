# SmartSmash architecture

## Flight experiments and session data

The badminton catalog owns detector, association, refinement, shot and flight contracts. Browser services provide source frames and create one temporal inference worker per detector run. SmartFlow serves a fixed local file allowlist. CPU and WebGPU use identical pinned weights. Model identity travels with detections. No weights, inference server or research credentials enter the Android package. Native window scans seek to preceding sync samples and avoid decoding unrelated groups. Downstream work is cancelled with the run.

Ordinary replay consumes the automatic active-play worker's observed trace and the existing measurement decision. A development flight cannot satisfy a measurement port. See [decision 0014](decisions/0014-flight-experiments.md). Session functions in `src/analysis/sessions.ts` build highlights and retain only opted-in versioned summaries. A read failure disables display and prevents overwriting stored history. Keep media, history and the optional leaderboard independent. Only a deliberate leaderboard action talks to its separate loopback service. [Local operation and rollback](flight-lab.md#local-leaderboard).

For the reusable SmartFlow engine and how the editor calls it, see [SmartFlow codebase](smartflow-architecture.md). For the inputs, units, results and fixtures for each calculation, see [Algorithm contracts](algorithms.md).

## Dependencies

Arrows point from a caller to a dependency.

```mermaid
flowchart TD
    Browser[Browser] --> App[React app]
    Android[Android preview WebView] --> App
    App --> Workflows[Review workflows]
    Workflows --> Media[Recording and frame adapters]
    Workflows --> Shot[Shot evaluation]
    Workflows --> Ranking[Shot ranking]
    Workflows --> Rally[Rally analysis]
    Workflows --> Reference[Reference rally]
    Workflows --> Host[Browser analysis adapter]
    Pipeline[SmartFlow page] --> Host
    Host --> Badminton[Portable badminton stages and presets]
    Badminton --> Engine[SmartFlow engine]
    Pipeline --> Media
    Viewer["Native R&D viewer"] --> CourtDetection
    Viewer --> PlayerTracking
    Viewer --> ActivePlay
    Host --> CourtDetection[Court detection]
    Host --> PlayerTracking[Player tracking]
    Host --> ActivePlay[Active play and contacts]
    Media --> Timing[Capture timing]
    Media --> Projective[Projective geometry]
    Shot --> Timing
    Shot --> Flight[Flight-plane calibration and projection]
    Shot --> Speed[Smash speed]
    Shot --> Projective
    Speed --> Timing
    Flight --> Projective
    Rally --> Strokes[Rally duration and strokes]
    Rally --> Movement[Player movement]
    Strokes --> Timing
    CourtDetection --> Court[Court geometry and floor calibration]
    PlayerTracking --> Court
    PlayerTracking --> Movement
    ActivePlay --> Court
    Movement --> Court
    Court --> Projective
```

The review layer coordinates user actions, recording lifecycle, and presentation. Media adapters use the shared frame and timing contracts and implement browser I/O. The `src/analysis/` modules group court detection and calibration, player tracking and movement, and rally metrics. `src/analysis/badminton/` connects those stages as a typed graph for product replay and the browser-based development workspaces. Flight-plane and court-floor calibration share projective math and apply their own calibration rules. The SmartFlow editor and the native viewer are development hosts and stay out of the web and Android bundles. [Review boundary decision](decisions/0006-separate-algorithms-from-review.md) · [Recording analysis module decision](decisions/0010-organize-recording-analysis.md) · [Local R&D hosts](#local-rd-hosts)

## From recording to result

1. App passes the chosen file or link to `useRecordingImport`. The hook calls `loadRecording`, which selects a source adapter and returns `ReviewMedia`. The hook owns cancellation and media disposal. A failed or cancelled import leaves the active recording available. [App](../src/review/App.tsx) · [Import workflow](../src/review/useRecordingImport.ts) · [Recording dispatch](../src/media/recording.ts)
2. A capture source supplies a verified `FrameIndex`. A presentation source supplies stable frame IDs and video time for rally review. The presentation adapter reads all fragment headers before indexing a fragmented MP4. `FrameViewer` requests an image by frame ID, closes the bitmap after use, and reports decoded-frame readiness. Mark coordinates use oriented source pixels. [Media contract](../src/media/contracts.ts) · [AVC source](../src/media/avc-source.ts) · [Frame viewer](../src/review/FrameViewer.tsx)
3. `useSmashReview` owns calibration and candidate drafts, their revisions, and result export. It builds typed inputs through the review model, evaluates each shot, and ranks the reviews. `useSmashPlayback` owns frame position, readiness, and replay timers. Ranking supplies the replay frame IDs. [Smash workflow](../src/review/useSmashReview.ts) · [Review model](../src/review/model.ts) · [Playback](../src/review/useSmashPlayback.ts)
4. App holds the rally session across view switches. `RallyWorkspace` edits the draft and calls the rally analysis facade for the current frame. The video link dialog holds YouTube marks and bookmarks by video ID. Its reference panel displays duration and stroke count from the entered video times. An attached MP4 opens frame review and retains the source link. [Rally workspace](../src/review/RallyWorkspace.tsx) · [Link dialog](../src/review/VideoLinkDialog.tsx) · [Reference panel](../src/review/ReferenceRallyPanel.tsx)
5. Presentation-time recordings open `AutomaticCourtWorkspace`, which starts the bundled analysis workflow. The court worker samples oriented frames and fits the active court. Once court geometry is available, the workflow starts the existing player and active-play workers and forwards their progressive results. The desktop browser runs those branches independently. The packaged Android host schedules one analysis worker at a time to leave capacity for playback and seeking. A native video element plays the source file and reports the presentation time of each displayed frame. The workspace uses that time to select overlays. The indexed reader handles paused frame inspection. Closing or replacing the recording cancels the workflow and releases its workers and the playback source. [Automatic workspace](../src/review/AutomaticCourtWorkspace.tsx) · [Bundled workflow](../src/analysis/flow/browser/automatic.ts) · [Playback decision](decisions/0008-use-native-video-for-recording-playback.md)
6. The optional desktop development workspace uses the same graph validator and runner with a separate algorithm registry and a per-recording artifact cache. The development server loads it for `?analysis=flow`, and production builds leave it out. The workflow JSON stores semantic connections and algorithm settings. Frame and media handles stay with the host. A paired run export records the source identity, frame plan, algorithm versions and code fingerprint. Product replay uses its bundled preset and its existing measurement eligibility checks. [Embedded workflow editor](../src/review/AnalysisFlowWorkspace.tsx) · [Development registry](../src/analysis/badminton/stages/index.ts) · [Graph contract](algorithms.md#recording-analysis-workflow) · [Graph decision](decisions/0012-use-versioned-recording-analysis-flows.md) · [Experiment workflow](../DEVELOPMENT.md#compare-player-detectors)

## Browser and Android preview

Both previews use the React entry point and the local AVC adapter and worker. The Android preview activity serves the production bundle from WebView assets and loads it with `preview=android`. That route opens files from the device through the system picker and sends review JSON to the host export bridge. The browser exports the same payload as a download. [React entry point](../src/main.tsx) · [Android activity](../android/app/src/main/java/com/smartsmash/preview/MainActivity.java) · [Android preview decision](decisions/0003-package-the-android-preview.md)

In the packaged app, the document reads the bundled model and WebAssembly files from the app origin and supplies local blob URLs to the analysis workers. This supports WebView builds that serve bundled assets to the document but fail a worker’s dynamic model import. The recording session owns the URLs and releases them after the workers finish or cancel. [Packaged player assets](../src/analysis/players/player-assets.ts)

## Local R&D hosts

Both hosts run on Windows for algorithm inspection.

SmartFlow is a second React entry, `rd-pipeline.html`, built with Vite's `rd-pipeline` mode. Its launcher prepares the player model, builds the page into a temporary folder, serves it on a stable loopback port and opens Chrome in app mode with a dedicated per-user profile. The stable origin lets the editor restore its versioned workspace document from local storage on launch. Closing the window stops the server and removes the session folder. The page opens recordings through the same local media adapter and runs the workflow with inspection enabled, which adds each step's output and run-relative timings to the run. The workspace document stores the workflow, step positions and panel layout. Run records stay in memory until exported. [SmartFlow](../src/rd-pipeline/SmartFlowEditor.tsx) · [Workspace document](../src/rd-pipeline/workspace-document.ts) · [Launcher](../scripts/rd/launch-pipeline.mjs) · [Host decision](decisions/0013-use-a-local-chrome-pipeline-workspace.md)

The native viewer is a Python desktop window that decodes and plays the recording itself. It starts two Node helpers. The court helper samples frames with FFmpeg and runs the shared TypeScript court fitter. The replay helper opens headless Chrome on a loopback Vite server and runs the app's indexer, player tracker and active-play analysis against the native court fit. The viewer looks up those results at the displayed frame, and its person boxes come from the same EfficientDet model through the Python runtime. [Viewer](../scripts/rd/viewer.py) · [Analysis bridge](../scripts/rd/rd_analysis.py) · [Court helper](../scripts/rd/court-cli.mjs) · [Replay helper](../scripts/rd/replay-cli.mjs) · [Runtime decision](decisions/0011-use-a-native-rd-viewer.md)

## Extension guides

### Add a video source

1. Add a source variant to `RecordingImport` and route it to a media adapter. For a link source, add parsing and validation and connect selection through `VideoLinkDialog`. [Recording dispatch](../src/media/recording.ts) · [Link adapter](../src/media/video-link.ts) · [Link dialog](../src/review/VideoLinkDialog.tsx)
2. Implement `ReviewMedia` with stable frame IDs, oriented geometry, abortable frame reads, and disposal. Return the presentation variant for video time. To return the capture variant, establish source-linked capture evidence and call `indexFrames` with the verified map. [Media contract](../src/media/contracts.ts) · [Source-linked media decision](decisions/0002-source-linked-media-evidence.md) · [Linked video timing decision](decisions/0005-video-time-for-linked-rally-review.md)
3. Verify accepted and rejected input, cancellation, and a successful import through the reviewer. [Source parsing tests](../tests/unit/video-link.test.ts) · [Import scenarios](../tests/e2e/reviewer.spec.ts)

### Add a rally metric

1. A stroke rate needs cumulative strokes and elapsed time. Add its calculation and typed result to `strokeMetricsAt`. Convert microseconds explicitly and define the result for an unavailable or zero elapsed time. Add position-based metrics in the player movement module, where projected positions and coverage are available. [Stroke metrics](../src/analysis/rally/stroke-metrics.ts) · [Player movement](../src/analysis/players/player-movement.ts)
2. Expose the result through `rallyFrame` and render it through `RallyOverlays`. For a metric offered on manual YouTube references, use the reference module's millisecond contract. [Rally composition](../src/analysis/rally/analyze-rally.ts) · [Rally display](../src/review/RallyOverlays.tsx) · [Reference rallies](../src/analysis/rally/reference-rally.ts)
3. Add an independently calculated expectation and an unavailable-data case. Verify any displayed result through the reviewer. [Rally unit tests](../tests/unit/rally.test.ts) · [Reviewer scenarios](../tests/e2e/reviewer.spec.ts)

<a id="add-an-analysis-graph-step"></a>

### Add a workflow step

The [SmartFlow entry point](../src/flow/README.md) re-exports the pinned Sandbox SDK. Sandbox packages the WebAssembly engine, TypeScript runner and workspace reader together. The [badminton stages](../src/analysis/badminton/README.md) own recording schemas, operations and presets. Sandbox validates typed dependencies and dispatches steps. SmartSmash supplies recording and inference services through its [browser adapter](../src/analysis/flow/browser/services.ts). The [Windows editor](smartflow-architecture.md) uses the native SDK from the same commit.

| Where to make a change | Module |
| --- | --- |
| Connect steps in the near-side or full badminton workflow | [Development presets](../src/analysis/badminton/preset.ts) |
| Define a step or add an algorithm | [Recording and frame sampling](../src/analysis/badminton/stages/frames.ts), [court and net](../src/analysis/badminton/stages/court.ts), [players](../src/analysis/badminton/stages/players.ts), [shuttle](../src/analysis/badminton/stages/shuttle.ts), [audio, contacts and rallies](../src/analysis/badminton/stages/rally.ts), [replay output](../src/analysis/badminton/stages/replay.ts) |
| Expose a stage in the SmartFlow catalog | [Stage registry](../src/analysis/badminton/stages/index.ts) |
| Change trusted automatic replay | [Product preset](../src/analysis/badminton/automatic-preset.ts) and [product stages](../src/analysis/badminton/stages/automatic-replay.ts) |
| Resolve registrations and settings or report invalid wiring | [Workflow validator](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/validate-flow.ts) and [Sandbox bridge](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/sandbox.ts) |
| Change worker callbacks, abort handling or artifact reuse | [Sandbox TypeScript runner](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/run-flow.ts) |
| Change shared readiness, scheduling or cancellation rules | [Sandbox execution](https://github.com/trinamntn08/SmartFlow-Sandbox/tree/fdf17d0409a611490c3caad3af36d26b027d9c40/src/flow/execution) and [pin update procedure](plans/sandbox-engine.md) |
| Exchange workflows or expose a Windows method | [Schema 2 adapter](../src/rd-pipeline/sandbox-exchange.ts), [desktop catalog](../scripts/rd/desktop-catalog.ts) and [native registry](../integrations/smartflow-desktop/registry.cpp) |

1. Add the output type to `FlowPortValues` under a versioned schema name when the step produces a new kind of evidence. Keep the value compact and JSON-serializable, with frame IDs and presentation microseconds for anything tied to a frame. [Port types](../src/analysis/badminton/ports.ts)
2. Declare the step with `defineNode.contract` in the corresponding stage module: its title, typed inputs, the optional ones, and a title, version and validated settings for each algorithm. Give each numeric setting a `label` with its unit. SmartFlow shows these titles and labels. Add the code with the contract's `implement`, one `run` function per algorithm that returns an outcome. List the contract and its implementation in the development registry, which builds the catalog from the contracts. Return `insufficient-evidence` or `unsupported-input` with a reason when the step cannot produce a result. [Node definitions](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/registry.ts) · [Stage registry](../src/analysis/badminton/stages/index.ts)
3. Connect the step in a preset when it belongs in the default workflows, and add its output to the replay step's inputs when the workspace should display it. Product replay changes go through the trusted preset and its existing measurement checks. [Presets](../src/analysis/badminton/preset.ts) · [Bundled workflow](../src/analysis/flow/browser/automatic.ts)
4. Cover validation, caching and cancellation with runner fixtures, then run the step through the embedded workflow editor and SmartFlow. [Workflow unit tests](../tests/unit/analysis-flow.test.ts) · [Embedded editor scenarios](../tests/e2e/analysis-flow.spec.ts) · [SmartFlow scenarios](../tests/e2e/rd-pipeline.spec.ts)
