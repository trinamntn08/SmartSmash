# Shuttle and flight experiments

## Outcome

From a single local AVC, compare detectors, retain the observed shuttle at high sampling rates, inspect contacts and model a flight in SmartFlow. Ordinary replay must remain usable with unsupported capture timing. Deliver a local session record, highlights and a separately enabled, moderated leaderboard.

## Scope, criteria and ownership

Baseline `2b56ea0` on `feat/smartflow-flight-experiments`. The investigation at `6e4c32f` is an ancestor. The primary agent owns integration, research hosts, schemas, benchmarks and persistence. The tracking builder owns time-aware tracking, contact refinement and classification. The flight builder owns calibrated reconstruction. The UI builder owns both interfaces and their Chrome tests.

- [x] 1–3. Confirm scope, automatic recording entry point and upstream state.
- [x] 4–5. Validate versioned experiment graphs, input equivalence, reference separation and failure states.
- [x] 6–7. Test a clean 1200 px/s path from 24 to 240 fps, irregular timing, distractors, cuts and missing observations. Run temporal models locally. Measure observed coverage and latency with a fixed input before comparing candidate quality.
- [x] 8. Verify muted contacts, native-resolution windows, timestamp order, shot classification and unknown events.
- [x] 9–10. Compare free and constrained fits on independent projections. Reject unsupported timing, geometry, net crossings and revision mismatches. Keep the existing 15–45 ms metric and [qualification gates](automatic-replay-measurements.md).
- [x] 11–12. Verify synchronized inspection, summaries, opt-in history, highlight boundaries, disabled network service, moderation, revocation and ties.
- [x] 13. Run the unit, Chrome, reference, build and offline emulator checks.
- [x] 14. Complete independent review and prepare the verified candidate for delivery. Verify matching branch commits after publication.

## Verification and handoff

Compare identical source IDs and samples. Preserve the existing rear-view, camera and speed cohorts and [performance targets](algorithm-improvements.md). Require independent shot labels for any classification claim and independent same-shot measurements for physical metrics. For fastest-shot release require no false confident winner on paired sessions including unresolved ties. Keep all new science in SmartFlow while unqualified. Record observations here as checks finish.

## What the experiments established

Windows, AMD Ryzen 5 5500U, 16 GB, Node 24.19.0, Chrome, 720p30 doubles excerpt. See the [reproduction guide](../flight-lab.md) and [promotion gates](../decisions/0014-flight-experiments.md). Raw diagnostics, identity, checksums and screenshots stay under the ignored `.tmp/flight-lab/` directory.

### Tracking

Before the fix, four stored observations spanned less than 64 ms at high rates. The one-second 1200 px/s control gave 31/31 at 30 Hz and zero links at 60, 120 and 240 Hz. With timestamp-aware confirmation, all observations link at 24, 30, 45, 48, 50, 60, 90, 100, 120 and 240 Hz including the end points. A separate 30,000-sample control took about 84 ms for observed paths and 117 ms for Kalman in Node. Heap changes of about 9 and 8 MiB include results. These are single runs.

The two SmartFlow presets shared 105 oriented source frames and court fit. The second run reused the recording, frame plan, court, TrackNet candidates and corresponding Kalman branch. Durations are approximate detector wall times from the uncached pass on a busy CPU. A candidate row means at least one proposal. A linked row means an observation, excluding predictions.

| Detector | Candidate rows | Observed path | Kalman | Detector seconds |
| --- | ---: | ---: | ---: | ---: |
| Bright motion | 104 | 79 | 74 | 7.0 |
| YOLO11s shuttle | 15 | 0 | 0 | 231.8 |
| TrackNet V3 | 57 | 22 | 23 | 365.4 |
| WASB | 28 | 19 | 19 | 173.0 |

Bright motion gave the most linked frames. The excerpt has no verified localization labels. Coverage cannot decide which tracker found the correct object. Both YOLO branches abstained. Flight laboratory on TrackNet proposed one clear, revisited 13 native frames, linked five and proposed no refined contact. All four models rejected the available segments for inadequate span, view, residual or convergence. Keep temporal inference outside automatic replay.

On a 500 px/s control the four-point seed remained unconfirmed at 63,999 µs and confirmed at 64,000 and 64,001 µs. A fifth observation linked at 111,999 and 112,000 µs after confirmation and remained unlinked at 112,001 µs.

Replaying the four saved candidate sets through Kalman at a gate of four standard deviations and 3 px noise changed the bright-motion associations. Proximity alone linked 86 rows, detector score alone linked 80, the 30% detector and 70% width-scaled proximity blend linked 77 and the same blend with uncertainty scaling linked 74. The other three detectors gave identical selections across all four settings. Every default run reproduced the saved selection.

For a small crop sensitivity check, decode the same source frames to RGBA and run the Chrome WASM worker twice at threshold 0.5. The court and overhead crop removed the top 148 px of the 720p frame. TrackNet yielded 8/8 proposals in both views on zero-based frames 16–23. The two sets of source points differed by 0.58–5.87 px. WASB yielded 3/3 on frames 18–20 at full frame and 0/3 with the crop. These windows were chosen for known detections. No point labels were available to identify the better setting.

Browser WASM and native CPU ONNX Runtime 1.23.2 received the same decoded window with independently packed tensors. Peak pixels matched for all eight TrackNet and three WASB outputs, with maximum score differences 0.00000337 and 0.00000003. Cold browser worker calls including setup took 22.36 s and 8.57 s respectively. Hardware GPU parity and costs remain untested. This comparison checks the pinned ONNX exports only.

### Contacts and native windows

The first-pass visual pilot covers only two contacts in the first 3.433 s of the original recording. The older direction-change comparison matched one. An exploratory bright-motion pass on all 5,445 frames over 181.5 seconds linked 4,170 Kalman rows and revisited 3,948 native rows. Within the reviewed interval, two of eight coarse proposals matched at ±67 ms. Both marks were in candidate windows but neither matched the single refined proposal. The full pass preceded the final reseed guard. A separate short original-frame pass with a different court plan also missed both. These are negative research results. Do not select defaults from them or transfer annotations to a re-encoded or clipped file.

Two disjoint 80 ms pre-contact and 120 ms post-contact windows returned 48 native frames on the 120 Hz fragmented B-frame control and 12 on the 30 Hz excerpt. Source identities and times agreed, the window gap split the track, and cancellation stopped processing. Cold runs took about 3.8 s and 1.0 s.

### Flight and qualification

Independent forward projection supplied 16 controlled flights. The first-observation speed comparison accepted 5 planar, 6 gravity-only, 14 drag and 10 net-plane fits. On the ten accepted by both drag models, median and p90 absolute relative errors were 0.016% and 0.521% for free drag, 0.013% and 0.041% for net-plane drag. Varying the drag assumption increased error. No unsupported net crossing passed. These figures describe simulation only.

A synthetic H.264 recording with a simulated 120 Hz hardware clock, fourfold slow motion and known target returned 172.801 km/h for 172.8 km/h through the separate 15–45 ms path. One shot could not establish ranking agreement. All four available originals were 30 fps. None had independent sensor timestamps, measured vertical lane bounds or paired same-shot speeds. Real classification, speed, angle, clearance, landing and winner accuracy remain unqualified. A new held-out cohort and an independently trusted capture source are required. No public leaderboard or real submissions were enabled.

As a separate negative control on the same simulated attempt, restricting the window to the top left 80 × 80 pixels produced 51,200 black pixels over eight frames. The capture tool returned `unresolved-cork` and the paired benchmark counted one invalid control with zero false measurements. This repeat is excluded from independent sample counts.

### Ordinary replay pilot

Run `node scripts/benchmark-replay.mjs --manifest .tmp/flight-lab/manifest.json --out NEW_DIRECTORY --repeat 2` per build. Use a matching original or control locally. The short fixed excerpt included 105 frames and only partial rally support. Chrome 159 and FFprobe 8.1.1 ran the baseline at `2b56ea0` and an integrated candidate before the last summary changes. Values below are the first and repeated runs, each in a fresh context. Repeat uses the same browser process. The playback-only controls dropped one frame each across both runs.

| Metric with analysis | Baseline | Candidate |
| --- | --- | --- |
| First playable frame, ms | 603 / 199 | 636 / 252 |
| Court lock, ms | 3045 / 2543 | 3171 / 2840 |
| First rally marker, ms | unavailable | 8153 / 7299 |
| Final analysis update, ms | 9746 / 10182 | 12109 / 10735 |
| Seek p95, three seeks per run, ms | 252 / 242 | 271 / 246 |
| Dropped frames | 4 of 99 / 1 of 99 | 2 of 97 / 0 of 99 |
| Sampled peak JS heap, MB | 40.7 / 45.1 | 39.8 / 40.7 |

Court lock was below five seconds. The candidate exceeded the proposed half-duration analysis target in both runs and missed 1% dropped frames on the first run. There was no complete rally to time. At 720p and with a short clip these results cannot establish 1080p30 performance or isolate an overhead from system load. Keep the temporal models opt-in. Repeat on longer independent recordings before making a performance claim.

## Engineering checks

- The Windows launcher served both original workflows. Switching EfficientDet between crop and full frame reused the source, plan, fit and alignment. The original contact method correctly withheld results without synchronized audio. Diagnostics for intentionally unavailable and corrupted TrackNet files explained the missing setup or checksum problem. The original player benchmark ran on one manually inspected development frame, solely as a compatibility check.
- Independent domain and interface testing found incorrect gap coverage, uncertain counts persisted as zero, chronology and storage faults, magnified candidate ambiguity, source mismatches and invalid benchmark selections. Red reproductions preceded fixes. Additional independent review identified a skipped-frame provenance mismatch, development file exposure, incomplete ranking calibration, null rolling-shutter rows and stale reported entries. Tests cover each correction. Reported entries are withheld immediately and refreshed rankings respect the active country filter.
- The independent change reviewer rechecked the staged changes against `2b56ea0`. Two further regressions covered a late uncertainty interval merging earlier ranks and mixed-source measurements reaching highlights. Both fixes passed targeted reproduction tests and independent reinspection.
- The corrected candidate passed TypeScript, 354 unit tests, 71 Chrome tests in sequence, the public reference test and both production builds. Unit discovery was scoped to `tests/unit` to exclude other worktrees. A court test had timed out during concurrent workloads. The serial rerun passed with a 64 MiB Node semi-space and the original 15 s timeout. SmartFlow's build still reports a large chunk warning.
- A workspace JDK 21 and isolated Gradle home built the Android preview and its v2 signature verified. On an offline Android 35 emulator the native picker opened a 123-frame AVC control, analysis finished, the match summary showed two rallies, playback advanced and a paused seek reached frame 123. Earlier attempts had intermittent decode failures on that emulator. No physical phone was attached. Device reliability remains unverified.
