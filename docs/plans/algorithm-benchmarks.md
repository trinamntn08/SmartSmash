# Algorithm benchmark plan

## Outcome

Measure whether a SmartSmash change improves the court fit, player tracks, shuttle evidence, rally timing, contact counts or playback on the same recordings. This is the Phase 0 test plan for the algorithm work. It covers footage intake, independent labels, scoring and a repeatable comparison against the current app. [Algorithm improvement plan](algorithm-improvements.md#phase-0-reproduce-the-baseline-and-build-the-measurement-harness)

## What can be tested today

| Area | Available now | Phase 0 work |
| --- | --- | --- |
| Browser replay and court | Open supported AVC through **Load local file**. Inspect the court fit and availability, seek across the video, and watch progressive movement and rally analysis. Run the existing media, court and active-play regressions. | Score court selection and landmark error against labeled views. |
| Player movement | Inspect two near-side tracks, their gaps, and cumulative distance. | Score floor position, identity, coverage, and distance on an independently measured route. |
| Rally intervals and contacts | Export **Export rally intervals** after analysis finishes. Score boundaries and contact candidates against time labels using the existing scripts. | Establish a session-disjoint holdout, enforce source and reviewed-range checks consistently, and consolidate coverage and timing metrics. |
| Shuttle evidence | Use the existing offline trajectory and YOLO comparisons for development. | Collect visible shuttle point labels and score localization independently of event timing. |
| Performance | Run the production preview and record elapsed times for visible milestones and native playback quality. | Instrument stages, finalize the paired replay procedure and report memory and I/O counts. |

The current app is ready for functional checks and the rally/contact scoring paths can run once labels exist. Algorithm candidates and real-footage acceptance testing depend on the implementation and labeled references. [Current regressions](../../tests/e2e/automatic-court.spec.ts) · [Existing scoring commands](../../README.md#independent-contact-and-rally-labels)

## Dataset to collect

For the first pilot, aim for four to six independently recorded sessions. Start with a centered rear view and a rear-corner view, then collect separate sessions that cover the same views for the holdout. Include singles and doubles if possible. Several continuous 30–60 second passages with original audio give enough play and dead time to mark the first labels. Keep one longer supported file for runtime and seek tests. Treat these numbers as a starting batch. The contact release evaluation still needs at least 100 rallies and 500 contacts across held-out sessions and camera placements. [Release criteria](automatic-replay-measurements.md#scope-and-acceptance-criteria)

| Priority | What to capture | What it tests |
| --- | --- | --- |
| 1 | Fixed landscape view behind the baseline, centered and off to a rear corner. Include both baselines, sidelines, the net, both halves and room above the court for high shots. | Court selection, near/far geometry and ordinary replay. |
| 2 | Continuous play with audio, from before the serve through the break after the point. Keep visible lets, faults, occlusions and ordinary quiet breaks. | Serve and end timing, missed contacts and false events in dead time. |
| 3 | One busy adjacent court or dark/low-contrast markings. If available, include similar shirts, crossings and jumps. | Court ambiguity, player identity and hard shuttle examples. |
| 4 | From the same fixed setup, film one player walking a measured route with visible start, turns and end. Record the route lengths and direction separately. Include a short no-play stretch or a view with no usable court. | Independent distance accuracy and expected abstentions. |

For immediate browser testing, use H.264/AVC MP4, 1080p or lower, standard 30 fps, and a fixed landscape orientation. Check that the local file is at most 128 MiB and 30,000 frames. Keep the camera originals with their audio and metadata. If you also make a compatible excerpt, keep its parent and exact source range and label the exact file being scored. Retain rotated, HEVC, wide-angle and handheld originals as separate coverage cases. Keep footage, labels, and per-clip reports in ignored local paths and use recordings you have permission to evaluate. [Recording support](../../README.md#development)

## Labeling and scoring

1. **Inventory and reserve footage.** For each original, log a local session and clip ID, SHA-256, video track, codec, dimensions, orientation, duration, audio, court markings, camera placement, singles/doubles and known changes or gaps. Record derivatives with the parent hash and source range. Split by recording session before tuning. Keep every excerpt, transcode and muted copy in the parent session's partition. Retain at least two independent sessions for the first holdout where coverage allows. Document empty strata in the pilot report.
2. **Annotate before seeing predictions.** Export presentation timestamps for the actual clip. Use zero-based frame ordinals and integer microseconds for labels. Review the picture and synchronized audio with analysis overlays and counters hidden. Keep reviewed dead time, positive events, occluded or unknown ranges, and partial rally edges explicit. Ask a second reviewer to check the holdout and adjudicate disagreements. Record each contact's best timestamp and plausible bracket. Keep court/player coordinate labels in source pixels with an independent floor conversion where needed. [Contact and rally label schema](../../README.md#independent-contact-and-rally-labels)
3. **Run the same evidence through each candidate.** Freeze source hashes, reviewed ranges, label version and tolerance before comparing paired outputs. Save raw and scored outputs together locally. Evaluate every expected attempt including a withheld result, unsupported view or crash. Report why it was withheld and keep the coverage denominator. Use the same reviewed cohort for both commits. Separate generated controls, real development clips, held-out footage and exploratory formats in the report.

| Signal | Reference and scoring procedure |
| --- | --- |
| Court | Label the target court and visible intersections across both halves, including representative frames before and after any movement. Calibrate scoring in metres from independent landmarks or surveyed references. Score landmarks withheld from that reference fit, report median and p90 error by half, and count correct, wrong and unavailable court decisions out of all eligible views. Include an ambiguous and no-court control. |
| Players | Mark grounded foot contact, temporary player IDs, and visibility on selected frames. Sample ordinary movement at a fixed cadence and add labeled challenge windows around crossings and occlusion. Score median and p90 floor error on matched visible points. Report eligibility, coverage, identity switches and fragmentation together. Compare walking distance to the recorded route length. Report supported subsegments separately when the full route has gaps. |
| Shuttle | Label the center or blur extent where visible and mark absent, occluded and unknown frames. Score visible-frame recall, localization error in source pixels, gap lengths and false detections in reviewed absent frames. Report inferred or filled points separately. Use the same clip, frames and source coordinates across crops and models. |
| Rally timing | Mark observable serves, endings and reviewed play/dead time. Score start and end separately, plus absolute and signed duration error for fully matched intervals. Report p90 boundary error, complete coverage and withheld cases alongside matches. Use ±250 ms for the existing pilot comparison and the established p90 ≤100 ms boundary target for release. |
| Contacts | Match one-to-one within ±67 ms on reviewed ranges. Report precision, recall, median and p90 error, exact complete-rally count rate, signed count bias, and false detections per reviewed dead minute. Score lets, faults and terminal contacts using the replay contract. Run tolerance sensitivity separately from the release result. [Event rules and gates](automatic-replay-measurements.md#scope-and-acceptance-criteria) |

## Benchmark runbook

1. **Use a known build.** Record the commit SHA, model and runtime artifacts, active features, hardware and Chrome version. Build and start the production preview with `npm run build` and `npm run preview -- --host 127.0.0.1 --port 4180`. Open the exact labeled recording in the standard picker and save the finished analysis export. Log if the app withholds an export.
2. **Run the existing scoring commands.** Run each against the original baseline and candidate outputs. Use the SHA-256 in the timeline export as the label identity and verify that it exactly matches the exported source hash. The current boundary script accepts an absent hash and evaluates all emitted boundaries. Use a fully reviewed clip for that comparison until reviewed-range handling and mandatory source identity land. The contact scorer already applies `reviewedRanges`. Keep separate label files when missing edge conventions differ. Use `null` plus the observed bound for a missing edge in the boundary labels. Use the supported range and `partial` for the contact labels. [Boundary inputs](../../README.md#automatic-active-play-timing) · [Contact inputs](../../README.md#independent-contact-and-rally-labels)

   ```sh
   node scripts/benchmark-strokes.mjs --video clip.mp4 --frame-times
   node scripts/benchmark-active-play.mjs --labels boundary-labels.json --result smartsmash-rally-intervals.json --tolerance-ms 250
   node scripts/benchmark-strokes.mjs --video clip.mp4 --rally-labels contact-labels.json --contact-export smartsmash-rally-intervals.json --tolerance-ms 67
   ```

3. **Compare runtime with the same playback script.** Use at least three repeats per clip with analysis results cleared and model assets already installed. Record first-ever model download and warm reopen as separate runs. Use the same 30-second playback window with analysis on and with the benchmark harness blocking analysis workers while preserving playback. Use the full playable span for shorter clips. Report dropped and total frames. Use fixed seeks including the beginning, a cut when present, and the last frame. Record time to first playable frame, court lock, first marker, first finalized rally and analysis completion. Report p95 seek latency, peak memory, read/decode counts, cold analysis time divided by clip duration, and any missing timing or counters. Keep the proposed desktop targets from the algorithm plan. [Performance targets](algorithm-improvements.md#scope-and-acceptance-criteria)
4. **Compare results by session and condition.** Report clip, rally, contact and frame counts with metric denominators, and show paired candidate-minus-baseline changes per clip. Keep representative failure cases and the reason for any exclusion. Freeze gates and named exceptions before reviewing holdout results. Reserve held-out sessions for final comparisons. Use results from development sessions to choose thresholds and models.

## Verification and handoff

- On `main` at `8f5a0c4`, a scoring smoke test indexed 100 frames from the generated browser fixture. With scripted labels and a constructed export, the contact scorer matched both contacts, the boundary scorer matched the serve and end with zero duration error, and both scorers rejected an export with the wrong source hash. This verified the input and scoring workflow. Real footage needs independent labels and outputs from the app.
- Start with a small reviewed batch of current footage and add the new sessions when available. Run frame indexing and rally/contact scoring on one supported clip and one negative or withheld case. Record both the output and whether the score denominator is valid. Add court/player/shuttle scorers and the instrumented runtime harness after the label formats are exercised.
- Phase 0 completes when a second run from the documented baseline reproduces source identity, scored event counts and expected rejects, and produces local reports for court, players, shuttle, rallies, contacts and performance. Publish aggregate results and caveats in repository docs. Keep source files and individual reports local.
