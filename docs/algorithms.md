# SmartSmash algorithm contracts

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

`reference-rally.ts` uses manually entered elapsed video time in integer milliseconds. `parseReferenceTime` and `formatReferenceTime` convert between text and milliseconds. `setReferenceBounds` and `addReferenceStroke` return updated marks or `null` for invalid edits, including duplicate strokes and strokes outside the bounds. `summarizeReferenceRally` returns the interval in milliseconds when both bounds exist, and the number of stored strokes. [Reference rally](../src/analysis/rally/reference-rally.ts) · [Reference rally tests](../tests/unit/reference-rally.test.ts)

## Court-floor calibration and player movement

`court-geometry.ts` models a fixed 6.1 m by 13.4 m doubles court. `calibrateCourt` takes pixel corners in near-left, near-right, far-right, far-left order and returns the floor homography or `null`. The near-left floor corner is the origin. The x-axis crosses the court width and the y-axis follows its length. [Court geometry](../src/analysis/court/court-geometry.ts)

`buildCourtTracks` takes the ordered corners, player floor marks keyed by frame ID, and a frame-time lookup in µs. `playerMovementAt` samples the tracks for a start time and a playhead time. It reports pixel and metre positions, cumulative distance, a time-coverage fraction, and trails. It bridges projected marks up to 500,000 µs apart and retains separate trails around unobserved breaks. An invalid fit or missing usable observations leaves distance unavailable. [Player movement](../src/analysis/players/player-movement.ts) · [Perspective and gap tests](../tests/unit/rally.test.ts) · [Court distance decision](decisions/0004-estimate-distance-on-the-court-floor.md)

`analyzeRally` and `rallyFrame` compose stroke metrics and player movement for the review workflow. [Rally analysis](../src/analysis/rally/analyze-rally.ts)

## Automatic court detection

`detectCourt` reads up to 13 evenly spaced presentation frames and sends downsampled luminance images to a worker. `findActiveCourt` aggregates static line evidence, tries homographies from pairs of line candidates and scores projected sidelines, baselines and service markings against the images. It checks the fitted proportions, perspective and line stability across samples. Spatial motion helps rank distinct candidate courts. The result contains an ordered court outline and floor lines in oriented source pixels, or a reason for unavailable geometry. It supports a fixed rear view and needs visible markings across both court halves. [Court detection](../src/analysis/court/detect-court.ts) · [Active-court selection](../src/analysis/court/find-active-court.ts)

## Automatic player tracking

`trackPlayers` sends the original video and detected court to a worker. `scanAvc` decodes in source sample order once and supplies presentation frames at roughly six samples per second. The worker's `detectPlayers` function runs one person detection pass per selected frame on a crop around the half nearest the camera. It estimates a floor point from the bottom centre of each person box, filters by the projected net line and measures a small shirt-colour sample for matching. [Player tracking](../src/analysis/players/track-players.ts) · [AVC scanning](../src/media/scan-avc.ts) · [Inference and cropping](../src/analysis/players/player-tracking.worker.ts)

`assemblePlayerTracks` checks that floor points are in the near half or its surrounding clearance, then associates up to two players by predicted floor position and colour. It smooths short tracks in court metres and hands the marks to the existing movement calculation. Partial tracks preserve observation gaps. Reported distances cover the recorded interval through the playhead and include any tracked movement between rallies. Track names are assigned within the clip. A track needs at least 25% clip coverage to be included. [Track assembly](../src/analysis/players/assemble-player-tracks.ts) · [Tracking fixtures](../tests/unit/player-tracker.test.ts)
