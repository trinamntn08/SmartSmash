# SmartSmash algorithm contracts

## Shuttle and flight experiments

The [lab guide](flight-lab.md) describes the selectable temporal detectors, timestamp-aware association, strike proposals, native windows and image-space shot classifier. Compare only observations on the same source, track, oriented coordinates, framing and frame plan. A candidate, prediction, image-plane turn or modeled sample never supplies an observed cork position. [Decision 0014](decisions/0014-flight-experiments.md) defines the four 3D experiments, validation cohorts and promotion criteria.

See the [architecture overview](architecture.md) for the call paths and state ownership. Shared types and version identifiers live in [measurement contracts](../src/measurement/contracts.ts). Time fields ending in `Us` are microseconds and fields ending in `Ms` are milliseconds. Pixel points are in the oriented image unless the field specifies coded pixels.

## Capture timing and eligibility

[`timing.ts`](../src/measurement/timing.ts) accepts a recording hash and track ID, an integer track time base, source samples, and a verified capture map. `indexFrames` returns frame IDs, presentation order, mapped capture times, and quality issues. Invalid source or map structure returns a blocking outcome. Ambiguous, unmapped, or nonmonotonic samples carry frame-level issues. `sourceFrameId` and `findFrame` build and resolve IDs. `mapCaptureUs` returns nominal or slope-perturbed capture time, or `null` when it cannot map the frame.

`isMeasurementFrame` requires a distinct exposure, capture time, capture segment, and no blocking issue. `hasBlockingTimingIssue` and `blocksCaptureRange` report timing interruptions and segment membership. `contactInterval` accepts ordered bounds at most 10,000 µs apart. `contactSegment` checks the same-contact grouping rule for two positions in the indexed frame list and returns the segment or `null`. [Timing fixtures](../tests/fixtures/timing-v1.json) · [Timing unit tests](../tests/unit/timing.test.ts)

## Flight-plane calibration and projection

[`geometry.ts`](../src/measurement/geometry.ts) takes corresponding perimeter-ordered pixel and metre corners, an independent check length, landmarks, and tolerances. `calibrate` returns a pixel-to-plane homography or a blocking geometry issue. The independent length must agree within 2% including its tolerance. `checkFraming` checks the calibration's fixed landmarks near the shot and at the end of the clip, with a 2 px displacement limit. `calibrationScenarios` returns the valid perturbed homographies or a blocking issue if a plausible case fails.

`projectCorkMarks` projects marked centres and their pixel uncertainty under one homography. It returns frame-keyed positions and uncertainty radii in metres. A nonfinite region or a mark or uncertainty extent outside the calibrated area yields a blocking geometry issue. The flight plane assumes a straight smash within the calibrated lane. [Geometry fixture](../tests/fixtures/geometry-v1.json) · [Geometry unit tests](../tests/unit/geometry.test.ts)

[`projective.ts`](../src/geometry/projective.ts) defines `Point`, `Quad`, and row-major `Matrix3`. `fitHomography` maps matching corners of convex quadrilaterals and `projectPoint` maps a point into the destination coordinate system. Singular fits, nonfinite projections, and projective horizon crossings can yield `null`. The module also supplies matrix multiplication and inversion, point containment, finite-side checks, and elementary point operations. The media adapter separately maps coded pixel-edge coordinates to oriented pixels with [`orientSourceGeometry`](../src/media/source-geometry.ts).

## Smash speed from timestamped positions

[`speed.ts`](../src/measurement/speed.ts) takes frame IDs and strictly ordered capture times for one validated scenario. `findMeasurementWindow` locates the 15–45 ms window after a given impact time and prepares linear interpolation at both endpoints. Missing endpoint coverage or gaps over 10,000 µs return blocking issues. `measureFlightPath` takes that window and its projected cork positions, including radii in metres. It returns the polyline length, endpoint chord, per-path distance bounds, and a reversal flag. A missing projected position returns a blocking issue. `speedKmhFromPathM` converts a distance from that 30 ms window to km/h. [Direct speed tests](../tests/unit/speed.test.ts)

[`evaluateShot`](../src/measurement/shot.ts) coordinates those algorithms with a `ShotCandidate`, a verified `FrameIndex`, a current calibration, and optional timing and depth alternatives. It checks contact and mark eligibility, evaluates nominal and bounded scenarios, and reports the versioned speed, supporting frames, replay bounds, and quality issues. An unusable shot carries a null measurement and the applicable issue. [Measurement fixtures](../tests/fixtures/measurement-v1.json) · [Shot and ranking tests](../tests/unit/shot.test.ts) · [Measurement integration tests](../tests/unit/measurement-integration.test.ts)

## Fastest-smash ranking

[`rankShots`](../src/measurement/ranking.ts) takes `ShotReview` records and returns `RankedResult` with the current revisions, counts, issues, result state, and replay IDs. It selects current eligible measurements with compatible source, calibration, and depth assumptions. The nominal km/h sets display order, with deterministic tie-breakers by impact time and candidate ID. A clear leader separates from every contender by both the speed bounds and the 3% nominal threshold. Equality at a threshold counts as close. Conflicting revisions, incompatible measurements, and unusable candidates affect eligibility and available results. [Shot and ranking tests](../tests/unit/shot.test.ts)

## Rally duration and strokes

`stroke-metrics.ts` takes start, end, and contact frame IDs, indexed frames, shot reviews, and a timeline. `isRallyTimeFrame` checks a frame against the requested clock. `analyzeStrokes` validates ordered bounds, selects timed frames, and deduplicates in-range contacts. `strokeMetricsAt` returns elapsed µs, cumulative strokes, and any eligible speed linked to the latest marked contact. Capture time requires a verified segment. Presentation time supports video review and supplies no linked smash speed. Invalid ranges and frames outside the range produce unavailable metrics. [Stroke metrics](../src/analysis/rally/stroke-metrics.ts) · [Rally tests](../tests/unit/rally.test.ts)

`reference-rally.ts` uses manually entered elapsed video time in integer milliseconds. `parseReferenceTime` and `formatReferenceTime` convert between text and milliseconds. `setReferenceBounds` and `addReferenceStroke` return updated marks or `null` for invalid edits, including duplicate strokes and strokes outside the bounds. `summarizeReferenceRally` returns the interval in milliseconds when both bounds exist, and the number of stored strokes. [Reference rallies](../src/analysis/rally/reference-rally.ts) · [Reference rally tests](../tests/unit/reference-rally.test.ts)

## Court-floor calibration and player movement

`court-geometry.ts` models a fixed 6.1 m by 13.4 m doubles court. `calibrateCourt` takes pixel corners in near-left, near-right, far-right, far-left order and returns the floor homography or `null`. The near-left floor corner is the origin. The x-axis crosses the court width and the y-axis follows its length. [Court geometry](../src/analysis/court/court-geometry.ts)

`buildCourtTracks` takes the ordered corners, player floor marks keyed by frame ID, and a frame-time lookup in µs. `playerMovementAt` samples the tracks for a rally start and a playhead time. It reports pixel and metre positions, cumulative distance, a time-coverage fraction, and trails. It bridges projected marks up to 500,000 µs apart when the second mark does not request a break. A mark with `breakBefore` starts a new segment and adds no distance or coverage across the interval. An invalid fit or missing usable observations leaves distance unavailable. [Perspective and gap tests](../tests/unit/rally.test.ts) · [Court distance decision](decisions/0004-estimate-distance-on-the-court-floor.md)

`analyzeRally` and `rallyFrame` compose stroke metrics and player movement for the review workflow. [Rally analysis](../src/analysis/rally/analyze-rally.ts)

## Automatic court detection

`detectCourt` reads up to 13 evenly spaced presentation frames and sends downsampled luminance images and one color sample to a worker. `findActiveCourt` aggregates static line evidence, tries homographies from pairs of line candidates and scores projected sidelines, baselines and service markings against the images. It checks the fitted proportions, perspective and line stability across samples. Spatial motion helps rank distinct candidate courts. The result contains an ordered court outline and floor lines in oriented source pixels, or a reason for unavailable geometry. It needs visible markings across both court halves. [Court detection](../src/analysis/court/detect-court.ts) · [Active-court selection](../src/analysis/court/find-active-court.ts)

Once the court is fitted, the detector searches the median luminance image near the projected midpoint. It looks for a band of tape between two posts, checks the post silhouettes near the proposed floor position, and looks for at least one visible base. It returns the supported `netY` in metres along the fitted court and the four post endpoints in oriented source pixels. The video replay draws the two posts and the tape between their tops. Ambiguous or weak evidence leaves tracking on the projected midpoint. [Net detection](../src/analysis/court/court-net.ts)

When fixed-position evidence is insufficient, the fallback isolates lines near the dominant foreground floor color. It requires evidence along and across the fitted court in every sampled frame within a translation of at most 3% of each image dimension, rounded to the sampled pixel grid. [Frame alignment](../src/analysis/court/court-alignment.ts) checks the same markings on presented frames and player inference frames. Replay shifts the outline and image markers by the matched offset. Player tracking removes that offset before converting floor points to metres. Frames without a match omit the overlaid geometry and leave gaps in player observations. The fallback uses one perspective fit across the recording.

## Automatic player tracking

`trackPlayers` sends the recording and detected court to a worker. `scanAvc` decodes in sample order and supplies presentation frames for person detection at roughly six samples per second. The worker calls `detectPlayers` on a crop around the near half and maps the bottom centre of each box to a floor point. The crop, near-side filters, and replay Court map share the net cutoff. The court fit provides the scale for distances. The image module extracts shirt RGB and contrast, the fraction of dark pixels around the legs, and a relative standing scale derived from box height and court perspective. Standing scale is sensitive to posture and box fit. The worker also samples decoded images between detections to flag abrupt visual changes. [Player tracking](../src/analysis/players/track-players.ts) · [AVC scanning](../src/media/scan-avc.ts) · [Image evidence](../src/analysis/players/player-image-evidence.ts) · [Inference and cropping](../src/analysis/players/player-tracking.worker.ts)

[`assemblePlayerTracks`](../src/analysis/players/assemble-player-tracks.ts) takes detections in increasing presentation time and an ordered court quadrilateral. It projects detections into the near half, filters duplicate positions, and passes at most two active track IDs and their two most recent accepted positions to a [`PlayerIdentityMatcher`](../src/analysis/players/player-identity.ts). Observations carry ground positions in metres, presentation times in microseconds, continuity segment numbers, detection confidence, and nullable appearance cues. The matcher returns an observation index, an unmatched result, or an ambiguous result for each track in input order. Each observation can belong to at most one track. The assembler records only accepted, spatially isolated observations in the appearance profile and starts a new movement segment after an ambiguous result or a cut.

The default matcher owns its appearance profiles and scores motion and appearance, then checks competing assignments. Segment changes require distinguishing appearance before an ID can resume. A sustained team-colour change around a cut or an observed absence can give a new lineup its own IDs. Returning lineups still require player-level evidence to reuse IDs. This assumes a fixed camera and one near-side singles or doubles lineup during play. Similar kits and overlapping players can leave gaps. Movement and trails use the existing court-distance calculation. A track needs at least 25% coverage of its lineup's near-side interval to be included. The displayed coverage uses elapsed video time through the playhead.

Tune `defaultPlayerIdentityTuning` in the identity module. To try another algorithm, pass a factory that supplies a fresh `PlayerIdentityMatcher` per recording as the final argument to `assemblePlayerTracks`. The same input contract supports tests using recorded detections without video decoding or person inference. [Tracking regressions](../tests/unit/player-tracker.test.ts) · [Sample verification](plans/near-side-player-identity.md)

## Automatic active-play timing

[`shuttle-flight.ts`](../src/analysis/rally/shuttle-flight.ts) generates court-bounded bright moving components and associates them across frames. It requires a player-associated flight hypothesis, uses stable on-court player positions to identify a launch, and looks for a descending track that becomes a stationary spot on the court floor. A synchronized AAC transient can corroborate a visual boundary. Rally entry requires visual shuttle evidence.

[`active-play.ts`](../src/analysis/rally/active-play.ts) assembles intervals from finalized observations. It excludes time across unresolved changes in court view and unobserved shuttle gaps. The worker publishes snapshots in timestamp order and pauses the coverage watermark while evidence is pending. `activePlayAt` evaluates the supported portions at the displayed frame. [Time basis](decisions/0009-use-presentation-time-for-automatic-active-play.md) · [Validation](plans/automatic-active-play.md)

## Contact evidence and replay measurements

[`contact-evidence.ts`](../src/analysis/rally/contact-evidence.ts) tests one observed shuttle path in source image pixels. `returnContact` takes a path, a pivot index, the side of the court, and whether player motion or an audio transient supports the moment. It needs two observed points on each side of the pivot with gaps of at most 80,000 µs, fits incoming and outgoing velocities, and requires both fits to pass close to the pivot. A contact needs an abrupt change of direction or a strong acceleration. Without player motion it needs a stronger turn, because audio alone has no direction. The result is a `ContactEvent` with a best time, an earliest and latest bound in presentation microseconds, the source frame ID, side, confidence and the evidence used. `buildContactAnalysis` keeps events inside reviewed rally intervals, drops those in excluded gaps, merges overlapping events for the same strike, and records where coverage becomes partial. Its results carry `development` qualification by default. [Contact tests](../tests/unit/contact-evidence.test.ts)

[`replay-measurements.ts`](../src/analysis/rally/replay-measurements.ts) turns those results into what replay may show at a frame. `shotCountAt` returns a confirmed or partial count only for a `qualified` analysis that has reviewed the requested time. Development analysis returns an unavailable state with its reason. `recordingSpeedIndex` checks a recording for verified capture frames close enough for the speed window, then reports that speed is unavailable until a metric flight plane is verified. `speedAt` returns a measured value only inside a ready speed window. The R&D viewer shows development counts with a `~` prefix through its own display path.

[`evaluateAutomaticSmash`](../src/measurement/automatic-speed.ts) is the gate for a future automatic speed. It requires a qualified capture clock, bounded exposure timing and alternate flight planes, then calls `evaluateShot`. It rejects a measurement whose bounds differ from the nominal speed by more than 15% and returns the replay window in which the speed may be displayed, at most 1.5 seconds long. [Smash metric](decisions/0001-first-smash-metric.md) · [Replay measurement plan](plans/automatic-replay-measurements.md)

<a id="recording-analysis-flow"></a>

## Recording analysis workflow

The [graph contracts](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/contracts.ts) define how a workflow is stored as a graph. The [badminton port types](../src/analysis/badminton/ports.ts) define its evidence types. A SmartSmash `FlowGraph` has `schemaVersion: 1`, an ID, 1 to 64 nodes and at most 256 edges. Each node names a versioned contract, a versioned algorithm and a JSON parameter object. An edge joins one node's output port to another node's input port. Evidence travels under versioned schema names listed in `FlowPortValues`. Frame-linked values carry the source frame ID and presentation time in microseconds. Boxes and shuttle points use oriented source pixels.

### Workflow formats and execution

| Boundary | Version and responsibility |
| --- | --- |
| Browser drafts, library and replay | SmartSmash schema 1 uses `contract` and `algorithm`. Incomplete drafts stay editable. |
| Windows exchange | Sandbox graph schema 2 uses `stepType` and `algorithm`. The [adapter](../src/rd-pipeline/sandbox-exchange.ts) maps versioned references and preserves IDs, settings and wiring. A workspace wraps the graph with layout. |
| WebAssembly | ABI 1 receives numeric indices, schema IDs and events. It handles up to 1,024 declared inputs across the graph. Media, model state and result values stay in SmartSmash. |

Open an older SmartSmash file in the browser and export a separate Sandbox copy. Resolve invalid connections before export. The browser omits the Results panel and rejects nested components, unavailable registrations and the Windows-only FFmpeg method. [Exchange instructions](../DEVELOPMENT.md#native-smartflow-editor)

[`compileFlow`](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/validate-flow.ts) checks a graph against a registry of node contracts and never runs an algorithm. It reports duplicate node IDs, unsupported contract or algorithm versions, invalid parameters, unknown endpoints, ports whose schemas differ, an input with more than one producer, a missing required input and cycles. A cycle diagnostic names the nodes on the cycle. An input wired to a node that was already rejected gets no second diagnostic. A valid graph returns its nodes in dependency order with defaults filled in. `readFlowGraph` parses untrusted JSON, copies only the known fields and names the limit a graph breaks.

For a run, `prepareFlow` resolves settings and registers ports through the [Sandbox bridge](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/sandbox.ts). The engine validates typed connections, checks required inputs and cycles, and returns a dependency order. The runner keeps this instance for dispatch. With streaming enabled, a declared streaming input can release a consumer on a partial result. Ordinary inputs wait for settlement.

[`createFlowRunner`](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/run-flow.ts) executes a compiled graph for one recording with a concurrency budget of one or two. When streaming is enabled, lightweight steps use no slot. Each step returns `ok`, `insufficient-evidence`, `unsupported-input` or `execution-error`. An outcome other than `ok` carries a reason for a person and can carry a stable `code` for callers that branch on the cause. A step whose required input is not `ok` is blocked with the reason. Optional inputs may be absent.

The runner keys each output by the recording, provenance, contract, algorithm, parameters and input keys. It reuses a cached `ok` or `insufficient-evidence` output with the same key, within a limit of 48 entries and about 12 MiB per recording session. Starting a new run cancels the previous one without waiting for its algorithms to stop. `cancel()` resolves once every started run has stopped, and disposing the runner clears the cache. A run that stops early marks its unfinished steps `cancelled`. An exception from the update callback goes to `onUpdateError` and leaves the run intact.

With inspection on, each step also reports when it became ready, started and finished on the run's monotonic clock. Reused steps and steps blocked before invocation have no start time. A streaming consumer that started on partial evidence keeps its `startedMs` even if an upstream failure later blocks it. [Engine tests](../tests/unit/flow-engine.test.ts) · [Workflow unit tests](../tests/unit/analysis-flow.test.ts)

The bridge maps `ok` to success, `execution-error` to failure, and both `insufficient-evidence` and `unsupported-input` to unavailable. A failed required dependency blocks the consumer. If a streaming consumer already started, its provisional output is withdrawn. SmartSmash preserves the specific reason in its report. Cancellation stops dispatch and signals workers. A replacement run gets its own instance. [Bridge tests](../tests/unit/sandbox-engine.test.ts)

### Replay and development presets

Product replay runs the trusted `automatic-replay-v1` graph, which wraps the existing court, player and active-play workers and forwards their progressive results unchanged. It runs two steps at a time on desktop and one in the packaged Android app, without caching. [Bundled workflow](../src/analysis/flow/browser/automatic.ts) · [Replay workflow tests](../tests/unit/automatic-replay-flow.test.ts)

The development registry provides these steps for the embedded workflow editor and SmartFlow. Each stage declares its contract apart from its code, so the catalog and graph validation need no open recording. The `nearSideFlow` preset connects the first seven rows, and `fullBadmintonFlow` adds the net, shuttle, contact and rally steps. Audio transients are available as an optional input. [Development registry](../src/analysis/badminton/stages/index.ts) · [Stage modules](architecture.md#add-a-workflow-step) · [Presets](../src/analysis/badminton/preset.ts)

| Contract | Algorithms | Inputs | Output |
| --- | --- | --- | --- |
| `recording.input` | `local-avc` | None | Source identity, geometry and time base |
| `frames.plan` | `court-and-player-samples` | Recording | Court, player and optional shuttle sample frames. `periodUs` defaults to 166,667 and `shuttlePeriodUs` to 0, which leaves shuttle sampling off |
| `court.fit` | `active-court-lines` | Frame plan | Detected court |
| `frames.prepare` | `court-offset-and-cuts` | Frame plan, court | Per-frame court offset and cut flags |
| `player.detect` | `efficientdet-near-crop`, `efficientdet-full-frame` | Frame plan, court, frame evidence, optional net | Person boxes and projected player detections. `scoreThreshold` defaults to 0.28 and `maxResults` to 5 |
| `player.track` | `near-side-identity` | Detections, court, optional net | Player tracks with their source frames |
| `replay.output` | `near-side-overlays` | Recording, plus any optional evidence to display | Replay coverage summary |
| `net.detect` | `court-guided-net`, `projected-net` | Court | Observed net, or an estimate projected from the floor fit |
| `shuttle.detect` | `bright-motion` | Frame plan with shuttle samples, court | Up to `maxCandidates` bright moving candidates per frame, 12 by default |
| `shuttle.track` | `observed-paths` | Shuttle candidates | One observed shuttle point per frame with a path segment number |
| `audio.transients` | `aac-transients` | Recording | Transient times in presentation microseconds |
| `contact.detect` | `player-and-audio-turns` | Shuttle track, optional player tracks and audio | Contact events. This variant needs tracked players and audio |
| `rally.segment` | `supported-shuttle-intervals` | Shuttle track, optional contacts | Rally intervals in presentation time |
| `rally.reference` | `existing-visual-evidence` | Recording, court | Rally intervals from the existing active-play worker |

A connected net step decides the near-side cutoff used by detection and tracking. Only an observed net adjusts it. An estimated net is for display, and without a connected net step the court fit's own observation applies. Player detection returns `unsupported-input` when its frame plan and its frame evidence describe different frames. The alignment, player detection and shuttle detection stages check that the host returned one sample per requested frame in the correct order. [Stage tests](../tests/unit/flow-stages.test.ts) [`trackShuttleCandidates`](../src/analysis/rally/shuttle-flow.ts) links candidates in court-aligned coordinates, starts a path only after several consistent points, and resets at a cut or a frame without a court offset. [`flow-events.ts`](../src/analysis/rally/flow-events.ts) derives contacts and rally intervals from that track. Graph results are development evidence until validated for product use. [Shuttle workflow tests](../tests/unit/shuttle-flow.test.ts) · [Workflow event tests](../tests/unit/flow-events.test.ts) · [Graph decision](decisions/0012-use-versioned-recording-analysis-flows.md)
