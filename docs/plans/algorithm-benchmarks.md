# Algorithm benchmark plan

## Outcome

Measure whether a SmartSmash change improves the court fit, player tracks, shuttle evidence, rally timing, contact counts or playback on the same recordings. This is the Phase 0 test plan for the algorithm work. It covers footage intake, independent labels, scoring and a repeatable comparison against the current app. [Algorithm improvement plan](algorithm-improvements.md#phase-0-reproduce-the-baseline-and-build-the-measurement-harness)

## What can be tested today

| Area | Available now | Phase 0 work |
| --- | --- | --- |
| Browser replay and court | Open supported AVC through **Load local file**. Inspect replay geometry and score source-linked landmarks in pixels and metres. | Add independently reviewed near- and far-half landmarks across camera views, including wrong-court cases. |
| Player movement | Score sampled near-side floor positions, track changes and coverage. Compare the replay's distance against a measured route with the reported coverage. | Expand reviewed footage and validate floor positions in metres and distance on measured routes. |
| Rally intervals and contacts | Export **Export rally intervals** after analysis finishes. Score boundaries and contact candidates against time labels using the existing scripts. | Establish a session-disjoint holdout, enforce source and reviewed-range checks consistently, and consolidate coverage and timing metrics. |
| Shuttle evidence | Use the existing offline trajectory and YOLO comparisons for development. | Collect visible shuttle point labels and score localization independently of event timing. |
| Performance | Use the replay runner for paired native playback, visible analysis milestones and paused seeks in desktop Chrome. | Measure internal analysis stages, first finalized rally, memory and read/decode counts. |

The current app is ready for functional checks and the rally/contact scoring paths can run once labels exist. Algorithm candidates and real-footage acceptance testing depend on the implementation and labeled references. [Current regressions](../../tests/e2e/automatic-court.spec.ts) · [Existing scoring commands](../../DEVELOPMENT.md#independent-contact-and-rally-labels)

## Dataset to collect

For the first pilot, aim for four to six independently recorded sessions. Start with a centered rear view and a rear-corner view, then collect separate sessions that cover the same views for the holdout. Include singles and doubles if possible. Several continuous 30–60 second passages with original audio give enough play and dead time to mark the first labels. Keep one longer supported file for runtime and seek tests. Treat these numbers as a starting batch. The contact release evaluation still needs at least 100 rallies and 500 contacts across held-out sessions and camera placements. [Release criteria](automatic-replay-measurements.md#scope-and-acceptance-criteria)

| Priority | What to capture | What it tests |
| --- | --- | --- |
| 1 | Fixed landscape view behind the baseline, centered and off to a rear corner. Include both baselines, sidelines, the net, both halves and room above the court for high shots. | Court selection, near/far geometry and ordinary replay. |
| 2 | Continuous play with audio, from before the serve through the break after the point. Keep visible lets, faults, occlusions and ordinary quiet breaks. | Serve and end timing, missed contacts and false events in dead time. |
| 3 | One busy adjacent court or dark/low-contrast markings. If available, include similar shirts, crossings and jumps. | Court ambiguity, player identity and hard shuttle examples. |
| 4 | From the same fixed setup, film one player walking a measured route with visible start, turns and end. Record the route lengths and direction separately. Include a short no-play stretch or a view with no usable court. | Independent distance accuracy and expected abstentions. |

For immediate browser testing, use H.264/AVC MP4, 1080p or lower, standard 30 fps, and a fixed landscape orientation. Check that the local file is at most 128 MiB and 30,000 frames. Keep the camera originals with their audio and metadata. If you also make a compatible excerpt, keep its parent and exact source range and label the exact file being scored. Retain rotated, HEVC, wide-angle and handheld originals as separate coverage cases. Keep footage, labels, and per-clip reports in ignored local paths and use recordings you have permission to evaluate. [Recording support](../../DEVELOPMENT.md#development)

## Labeling and scoring

1. **Inventory and reserve footage.** For each original, log a local session and clip ID, SHA-256, video track, codec, dimensions, orientation, duration, audio, court markings, camera placement, singles/doubles and known changes or gaps. Record derivatives with the parent hash and source range. Split by recording session before tuning. Keep every excerpt, transcode and muted copy in the parent session's partition. Retain at least two independent sessions for the first holdout where coverage allows. Document empty strata in the pilot report.
2. **Annotate before seeing predictions.** Export presentation timestamps for the actual clip. Use zero-based frame ordinals and integer microseconds for labels. Review the picture and synchronized audio with analysis overlays and counters hidden. Keep reviewed dead time, positive events, occluded or unknown ranges, and partial rally edges explicit. Ask a second reviewer to check the holdout and adjudicate disagreements. Record each contact's best timestamp and plausible bracket. Keep court/player coordinate labels in source pixels with an independent floor conversion where needed. [Contact and rally label schema](../../DEVELOPMENT.md#independent-contact-and-rally-labels)
3. **Run the same evidence through each candidate.** Freeze source hashes, reviewed ranges, label version and tolerance before comparing paired outputs. Save raw and scored outputs together locally. Evaluate every expected attempt including a withheld result, unsupported view or crash. Report why it was withheld and keep the coverage denominator. Use the same reviewed cohort for both commits. Separate generated controls, real development clips, held-out footage and exploratory formats in the report.

| Signal | Reference and scoring procedure |
| --- | --- |
| Court | Label the target court and visible intersections across both halves, including representative frames before and after any movement. Calibrate scoring in metres from independent landmarks or surveyed references. Score landmarks withheld from that reference fit, report median and p90 error by half, and count correct, wrong and unavailable court decisions out of all eligible views. Include an ambiguous and no-court control. |
| Players | Mark grounded foot contact, temporary player IDs, and visibility on selected frames. Sample ordinary movement at a fixed cadence and add labeled challenge windows around crossings and occlusion. Score median and p90 floor error on matched visible points. Report eligibility, coverage, identity switches and fragmentation together. Compare walking distance to the recorded route length. Report supported subsegments separately when the full route has gaps. |
| Shuttle | Label the center or blur extent where visible and mark absent, occluded and unknown frames. Score visible-frame recall, localization error in source pixels, gap lengths and false detections in reviewed absent frames. Report inferred or filled points separately. Use the same clip, frames and source coordinates across crops and models. |
| Rally timing | Mark observable serves, endings and reviewed play/dead time. Score start and end separately, plus absolute and signed duration error for fully matched intervals. Report p90 boundary error, complete coverage and withheld cases alongside matches. Use ±250 ms for the existing pilot comparison and the established p90 ≤100 ms boundary target for release. |
| Contacts | Match one-to-one within ±67 ms on reviewed ranges. Report precision, recall, median and p90 error, exact complete-rally count rate, signed count bias, and false detections per reviewed dead minute. Score lets, faults and terminal contacts using the replay contract. Run tolerance sensitivity separately from the release result. [Event rules and gates](automatic-replay-measurements.md#scope-and-acceptance-criteria) |

## Benchmark runbook

### Record a replay baseline

Run the [replay benchmark command](../../DEVELOPMENT.md#replay-baseline-benchmark) from the checkout you want to measure, immediately after its production build. Use a new output directory for each run. Keep both the manifest and output in `.tmp/` so local footage, paths, screenshots and labels stay outside Git.

The manifest lists a stable clip ID and a path relative to the manifest. Copy each clip's `sourceSha256` from the first report into the manifest to require identical bytes on later runs. `expectedCourt` can be `detected` or `unavailable`. `reviewFrame` is the one-based frame number for a screenshot and a paused seek. The runner also seeks to the first and last frames. `--clip ID` can be repeated to run a subset after inventorying the full manifest. The default is three paired trials per clip. Use `--repeat 1` for a smoke run or `--timeout-seconds` to adjust the wait for an individual analysis stage.

```json
{
  "clips": [
    { "id": "rear-view", "video": "../../dataset/rear-view.mp4", "expectedCourt": "detected", "reviewFrame": 90 },
    { "id": "no-court", "video": "../browser-fixtures/unverified-retimed.mp4", "expectedCourt": "unavailable" }
  ]
}
```

The runner records the checkout commit, build and model hashes, browser and host, source hash, track metadata and frame timestamps. Each fresh Chrome context uses the actual local file picker. The playback-only run blocks the court worker before it starts and retains native playback and the media worker. The two modes alternate order across repeats. Frame and drop counts cover the first 30 seconds sampled after native playback starts, or until a shorter clip ends. UI timings start at file selection. The first player label depends on the displayed frame, so treat it as an observed replay milestone. Final distances and their coverage are the app's estimates at the last frame.

Use the per-clip timelines to align independent labels. The runner saves source-verified rally exports when available, and records the court decision and reason for each analysis run. A missing export or metric remains unavailable. Use the existing commands below for event accuracy and record which ranges were independently reviewed. A court decision and tracking coverage establish behavior on the benchmark cases. Landmark labels and measured routes are still needed to score position and distance accuracy.

### Score court landmarks

Choose a visible target court and set `reviewFrame` in the replay manifest. Use the one-based frame number in the label file and the matching time from `frameTimesUs`. Read the original frame without replay overlays and mark only visible landmarks. Set `image` to source pixel coordinates measured from the top left. Set `court` in metres from the near-left doubles corner, with `x` increasing across the near baseline and `y` towards the far baseline. Use surveyed distances where available and record when measurements use nominal court dimensions. Include visible interior intersections as well as boundary points and label each half separately.

For example, to inspect review frame 60, extract zero-based presentation frame 59 from the original recording.

```powershell
ffmpeg -i clip.mp4 -vf 'select=eq(n\,59)' -frames:v 1 .tmp/frame-60.png
```

Use the source SHA-256 from the indexed timeline and the source image dimensions. A fixture with no court uses `"reference": "no-court"` and an empty `landmarks` array.

```json
{
  "schemaVersion": 1,
  "sourceSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "frameNumber": 60,
  "timeUs": 1966667,
  "width": 1024,
  "height": 576,
  "reference": "court",
  "courtSizeM": { "width": 6.1, "length": 13.4 },
  "landmarks": [
    { "id": "near-left-doubles-service", "image": { "x": 125, "y": 531 }, "court": { "x": 0, "y": 0.76 } }
  ]
}
```

Use `benchmark-court.mjs` with the replay report, clip ID and labels. Select a different analysis trial with `--repeat`. The replay runner records the aligned outline at the paused review frame. The scorer projects the independent landmarks against that geometry and reports median, p90 and counts in pixels and metres across all landmarks and by court half. A half with zero labels has null errors. The result also distinguishes a correct no-court decision, a missed court, a spurious detection and unavailable geometry. Keep labels and detailed reports local. [Court benchmark command](../../DEVELOPMENT.md#replay-baseline-benchmark)

### Score player movement

Set `playerFrames` in the replay manifest to the one-based frames selected for marking. The analysis trial records each requested frame and the last frame. Extract the original frames using the court-labeling command above, keep overlays hidden, and use the exact presentation times from `frameTimesUs`. Give each person a temporary label such as `walker` or `player-a` and keep it consistent across frames. Mark the visible stance foot or the midpoint of two planted feet. Omit occluded or ambiguous points and record the reason in the local notes. Add `court` coordinates only where independently known in metres, using the same origin and axes as the court labels.

Choose `matchMaxPx` before looking at replay predictions and keep it fixed across comparisons on the same footage. The scorer pairs as many references and replay tracks as possible within that radius, then uses the lowest total pixel error among those assignments. It reports matched and eligible positions, pixel and metre errors, and changes of matched track across sampled frames. An unassigned replay track can be a person whose position was left unlabeled. Frame-sample coverage is separate from the app's video-time coverage.

```json
{
  "schemaVersion": 1,
  "sourceSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "width": 1024,
  "height": 576,
  "matchMaxPx": 80,
  "frames": [
    { "frameNumber": 60, "timeUs": 1966667, "players": [
      { "id": "walker", "image": { "x": 310, "y": 470 } }
    ] }
  ],
  "route": { "id": "walker", "distanceM": 6 }
}
```

Use the optional `route` when the entire clip is a measured walk. Include reference frames at the start, turns, and finish. The scorer compares the measured total with the final replay distance for the associated track and retains the replay's rounded percentage of video-time coverage. Gaps can reduce the reported distance, so compare the distance difference alongside both coverage values. If the associated track changes between labeled frames, the route comparison is unavailable. Omit `route` for match footage without a measured distance. [Player benchmark command](../../DEVELOPMENT.md#replay-baseline-benchmark)

### Score and compare

1. **Use a known build.** Record the commit SHA, model and runtime artifacts, active features, hardware and Chrome version. Build and start the production preview with `npm run build` and `npm run preview -- --host 127.0.0.1 --port 4180`. Open the exact labeled recording in the standard picker and save the finished analysis export. Log if the app withholds an export.
2. **Run the existing scoring commands.** Run each against the original baseline and candidate outputs. Use the SHA-256 in the timeline export as the label identity and verify that it exactly matches the exported source hash. The current boundary script accepts an absent hash and evaluates all emitted boundaries. Use a fully reviewed clip for that comparison until reviewed-range handling and mandatory source identity land. The contact scorer already applies `reviewedRanges`. Keep separate label files when missing edge conventions differ. Use `null` plus the observed bound for a missing edge in the boundary labels. Use the supported range and `partial` for the contact labels. [Boundary inputs](../../DEVELOPMENT.md#automatic-active-play-timing) · [Contact inputs](../../DEVELOPMENT.md#independent-contact-and-rally-labels)

   ```sh
   node scripts/benchmark-strokes.mjs --video clip.mp4 --frame-times
   node scripts/benchmark-active-play.mjs --labels boundary-labels.json --result smartsmash-rally-intervals.json --tolerance-ms 250
   node scripts/benchmark-strokes.mjs --video clip.mp4 --rally-labels contact-labels.json --contact-export smartsmash-rally-intervals.json --tolerance-ms 67
   ```

3. **Compare runtime with the replay runner.** Use at least three repeats per clip with fresh browser contexts and model assets already installed. Compare the same 30-second playback window with analysis on and with the court worker blocked. Use the full playable span for shorter clips. Keep dropped and total frames together and use the same paused seek targets, including a cut when present. Compare elapsed times to the first decoded frame, court decision, first visible player label and completed analysis. Record first-ever model download and warm reopen separately when profiling those paths. Extend the measurements with first finalized rally, peak memory and read/decode counts before evaluating those targets. [Performance targets](algorithm-improvements.md#scope-and-acceptance-criteria)
4. **Compare results by session and condition.** Report clip, rally, contact and frame counts with metric denominators, and show paired candidate-minus-baseline changes per clip. Keep representative failure cases and the reason for any exclusion. Freeze gates and named exceptions before reviewing holdout results. Reserve held-out sessions for final comparisons. Use results from development sessions to choose thresholds and models.

## Verification and handoff

### First replay baseline

The production build of `5e39353` was measured in headless Chrome 158 on Windows with a Ryzen 5 5500U. The local manifest pins four recordings and two generated controls by SHA-256. Two real clips ran three trials each with analysis enabled and three with playback only. The other two real recordings were inventoried for later runs. FFprobe and the app agreed on frame counts for the exercised clips, and paused seeks reached the first, reviewed, and final presentation frames.

| Development clip | Court decisions | Median court decision | Median rally analysis finish | Last-frame player coverage | Dropped frames with analysis | Dropped frames with playback only |
| --- | --- | --- | --- | --- | --- | --- |
| Dark court markings, 2,079 frames | 3 detected | 2.9 s | 86.4 s | 28% and 53% | 5 / 2,700 | 2 / 2,700 |
| Adjacent court and burned-in overlays, 3,290 frames | 3 detected | 2.9 s | 154.7 s | One track at 77% | 1 / 2,699 | 0 / 2,699 |

The screenshots show the intended court at the selected review frame on both real clips. These are replay observations. Scoring court geometry and player movement requires independent landmarks, foot positions and measured routes. The raw report, screenshots, timelines and exports are local under `.tmp/benchmarks/replay/`.

All 24 browser trials completed. The no-court control played and sought correctly with the court unavailable and no rally export. On all three analysis passes of the labeled control, the two serves, two ends and two contacts matched their reference timestamps exactly. A second run of both hash-pinned controls reproduced the source identities, build hashes, and the same labeled rally export byte for byte. The boundary and contact scorers rejected an export with a different source hash. The replay runner also rejected a mismatched pinned manifest hash before starting Chrome.

`npm run build`, `npm run typecheck`, `node --check scripts/benchmark-replay.mjs`, and all seven tests in `npx vitest run tests/unit/rally-benchmark.test.ts tests/unit/stroke-benchmark.test.ts` passed.

### Pilot court landmark score

On the production build of `15d2932`, the replay runner captured the aligned court outline at frame 60 of the dark-marking development clip. Four near-half landmarks were marked on the original frame before collecting the replay outline. Median error was **4.5 px** and **4.2 cm** using nominal court dimensions. The p90 was **7.1 px** and **7.9 cm**. The far half had no labels in this pilot. The points are first-pass annotations pending a second review. The genuine no-court control returned a correct abstention with no numeric errors. The frame, labels and per-landmark scores are local under `.tmp/benchmarks/court-15d2932/`.

The production build, type check, both benchmark syntax checks and the five tests in `npx vitest run tests/unit/court-benchmark.test.ts` passed. The scorer rejected a mismatched source in the CLI and mismatched frames and image sizes in the unit tests.

### Pilot player movement score

On the production build of `50b55c2`, the replay runner sampled frames 60, 90, 120 and 164 of the dark-marking development clip. First-pass labels on the original frames supplied seven visible near-side positions. At the preselected 80 px matching radius, replay matched **6 of 7** with **15.5 px median error** and **29.2 px p90 error**. The scorer observed no matched track changes across those frames. One ambiguous stance was left unlabeled. The no-court control had zero eligible labels and no detected player positions. These samples cover four frames and await a second review. Independent floor coordinates and a measured walking clip are still needed for real-footage error in metres and distance error. The source frames, labels, and scores are local under `.tmp/benchmarks/players-50b55c2/`.

All four Chrome trials completed with the original production asset hashes. The CLI rejected labels from another recording. Type checking, the production build, syntax checks, and all ten court and player benchmark tests passed. The tests include a measured-distance comparison with missing coverage and an unavailable route score after a track change.

### Earlier verification and remaining coverage

- On `main` at `8f5a0c4`, a scoring smoke test indexed 100 frames from the generated browser fixture. With scripted labels and a constructed export, the contact scorer matched both contacts, the boundary scorer matched the serve and end with zero duration error, and both scorers rejected an export with the wrong source hash. This verified the input and scoring workflow. Real footage needs independent labels and outputs from the app.
- Collect and review centered and rear-corner sessions with a measured route, then reserve independent holdout sessions. Extend court scoring to far-half and wrong-court cases, and validate player movement in metres on independently measured references. Add a shuttle scorer after exercising its label format. Extend the runtime measurements as outlined above.
- Phase 0 completes when a second run from the documented baseline reproduces source identity, scored event counts and expected rejects, and produces local reports for court, players, shuttle, rallies, contacts and performance. Publish aggregate results and caveats in repository docs. Keep source files and individual reports local.
