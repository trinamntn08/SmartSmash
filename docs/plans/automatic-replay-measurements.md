# Automatic shot counting and shuttle speed

## Outcome

A player opens one recording and sees cumulative racket–shuttle contacts and active-play time on the same replay intervals. Replay shows average smash speed when the individual shot has verified exposure timing and metric flight geometry. Development annotations supply evaluation references.

## Scope and acceptance criteria

- Record each supported contact within a played interval, including the serve and a contact that causes a fault. A let ends an interval and retains contacts already played. A re-serve starts another interval. A missed serve adds zero. Landings, pickup and swings without contact leave the count unchanged.
- Use normalized presentation microseconds for contacts, intervals, coverage and replay. Keep clips that begin mid-rally and intervals with unresolved gaps partial. Permit zero for reviewed footage with no contacts.
- First qualify fixed rear views for counts. Proposed held-out targets are at least 95% precision and recall within 67 ms, median timestamp error at most 33 ms, at least 90% exact complete-rally counts, p90 observed rally-boundary error at most 100 ms, and at least 80% complete coverage of in-scope rallies. Report absolute and signed count errors, unknown footage, and detections in reviewed dead time. Evaluate at least 100 rallies and 500 contacts across sessions and camera placements before release.
- Use the existing cork path-speed metric from 15 to 45 ms after contact. Qualify a fixed, approximately side-on flight plane and a verified 120 or 240 fps source mode first. Retain the 10 ms contact-bracket and observation-gap limits, independently bound off-plane error and calibration, and reject unknown capture timing. For a qualifying setup, target at least 80% measurable coverage over 50 paired attempts, at most 10% median and 20% p90 relative error, and zero confident results on known-invalid controls. [Measurement contract](../decisions/0001-first-smash-metric.md)

## Steps and dependencies

1. Establish the benchmark contract. Export frame times and the recording hash for development labeling. Score source-linked contacts and reviewed intervals. Use an oracle rally reference first, then compare predictions from automatic intervals when those exist. Keep the existing provisional counter and candidate-array routes for baseline reproduction.
2. Collect and double-review local labels. Assign development and holdout by recording session. Start with raw clips and include occlusion, failed serves, interrupted play, and adjacent courts. Label visible contacts independently of model outputs. Mark unknown ranges explicitly. Record the two reviewers and any adjudication in local research notes.
3. Benchmark automatic contacts and rally boundaries together. Generate proposals from observed shuttle trajectory changes and first flight after a serve. Add wrist or racket motion on both sides and synchronized audio when available. Compare the cues independently and together. Use a small calibrated scorer before considering a learned temporal model. Reuse the active-play interval contract for both the clock and count.
4. Connect validated worker snapshots to replay. Derive stats from the displayed frame, show progress beyond the reviewed prefix, and expose partial results where coverage has gaps. Test playback, paused frame stepping, seeking across results, and replacement of a recording. Measure time to first playable frame, first finalized rally, and full analysis. Compare dropped frames and p95 seek latency with analysis off and on.
5. Qualify speed with an independent high-speed stereo reference for the same shots and metric window. Give the app only the candidate recording. Start with a narrow capture and plane setup, then compare monocular 3D reconstruction after paired ground truth exists.

## Verification

- Run `npm run typecheck` and `npm run test:unit` for benchmark and contract changes. Use the [benchmark commands](../../DEVELOPMENT.md#stroke-detector-benchmark) for source identity, time export, counts and legacy baseline reproduction.
- Before publishing either stat, exercise the normal recording picker and the proposed supported and rejection cohorts. Use the benchmark output to report contact, count and coverage errors together.

### First benchmark run

- Type checking and all 122 unit tests passed with `npm run typecheck` and `npm run test:unit -- --maxWorkers=1`. A CLI run also rejected a label file from a different recording by hash.

- The legacy TrackNetV3 direction-change baseline reproduced 6 of 13 provisional counter matches within 166.667 ms with 10 detections. Median absolute offset was 83.3 ms.
- A first-review visual annotation of a 3.43-second doubles segment recorded two contacts, including a serve. Using the same direction-change baseline and a 67 ms tolerance, the benchmark matched the return 33.3 ms early and missed the serve. The segment ends mid-rally. Its labels were prepared before inference and still need a second review. This is a check on real input, with too few contacts for release estimates.

### Automatic contacts and replay

- The browser worker emits experimental contact candidates keyed to the same source and presentation timeline as its active-play intervals. Serve candidates come from observed departure near a player in a service position. Return candidates require an observed change in flight close to a player, with upper-body motion or a supporting audio transient. Candidate events in excluded gaps or outside play are discarded. Overlapping evidence for the same strike is deduplicated.
- On a production Chrome upload, the rendered control matched both serves with zero timestamp error and no false detections in 2.8 seconds of dead time. On the first 3.43 seconds of the labeled doubles recording, the new visual worker matched zero of two contacts. The TrackNet trajectory experiment matched one. The public singles recording yielded four return candidates in a 30-second excerpt. That excerpt has independent boundary labels and still needs individual contact labels. The real recordings do not meet the release gate.
- One headless production run on the 110-second reference delivered the first frame in about 1 second and reached court lock in 4.4 seconds with analysis enabled. In five seconds of native playback, Chrome recorded 3 dropped frames of 157 with the background workers on and 7 of 151 with them blocked. Both observations exceed the 1% pilot target and require repeated runs. The 30-second singles analysis completed in about 78 seconds in a separate run.
- The Chrome replay regression exercises qualified fixture results, partial and analyzing count states, and removal of a measured speed during a pending seek. The speed core uses verified capture mapping, bounded metric geometry and exposure timing, and a support window ending before the next strike or dead shuttle. The simulated qualified 8× timeline produces 216 km/h at the correct presentation frame. Local presentation-only uploads cannot establish those prerequisites.

### Paired speed scoring

The [paired speed benchmark](../../DEVELOPMENT.md#paired-smash-speed-benchmark) checks source and metric agreement, counts abstentions, and scores accuracy, uncertainty and invalid controls for one capture setup. The tests use generated estimates to exercise the gates. The project has no eligible same-shot physical pairs yet.

### YOLO contact comparison

- **SmartSmash implementation.** Pose-only proposals use shoulder-relative wrist and elbow motion across three associated frames. Shuttle-only proposals use detected box centres to fit trajectory turns and detect departures. Fusion requires a flight proposal and nearby arm motion. The same fusion can use TrackNet observations. These are development proposal rules. Their frame times are estimates and their internal scores are uncalibrated. [Benchmark commands](../../DEVELOPMENT.md#yolo-contact-experiments)
- **Published approaches.** YOLO11 Pose produces human keypoints, and the Good-Badminton release supplies badminton shuttle box weights. TrackNetV3 uses consecutive images and trajectory inpainting for shuttle localization. MonoTrack uses 2D shuttle tracks and player positions to estimate hit frames. These sources motivate the different inputs to the comparison. [YOLO11](https://docs.ultralytics.com/models/yolo11/) · [Good-Badminton](https://github.com/yo-WASSUP/Good-Badminton/releases/tag/v0.1.0) · [TrackNetV3](https://people.cs.nycu.edu.tw/~yushuen/data/TrackNetV3.pdf) · [MonoTrack](https://arxiv.org/html/2204.01899#S4.SS4)
- **Hypotheses to test.** Court and player association may reject detections from adjacent courts. A temporal detector may recover motion-blurred shuttles and short occlusions. Audio may help distinguish nearby contact from a swing when its timing agrees with the target-court trajectory. Test each cue on separate sessions with reviewed no-contact intervals, simultaneous play and occlusions.

With the full frame, 640-pixel model input and 67 ms matching tolerance, the Windows CPU pilot returned the following results. Each cell gives matched contacts over detections scored in the reviewed time ranges.

| Source and contact labels | YOLO Pose | YOLO shuttle | YOLO fusion | TrackNet direction change | TrackNet + Pose | Replay worker |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Owner doubles excerpt, two visually labeled contacts including a serve | 1/5 | 0/0 | 0/0 | 1/1 | 0/0 | 0/0 |
| Public singles excerpt, one reviewed serve window | 0/0 | 0/0 | 0/0 | — | — | — |
| Muted broadcast doubles, six reviewed serve windows | 1/1 | 0/0 | 0/0 | — | — | — |
| Rendered control, two scripted serves | 0/0 | 2/2 | 0/0 | — | — | 2/2 |

- On the owner excerpt, Pose matched the return at the labeled frame and produced four false detections, including two in dead time. TrackNet matched the same return 33.3 ms early. Requiring YOLO Pose agreement removed that match. The YOLO shuttle model returned boxes in 3 of 104 evaluated frames. Extraction processed 120 frames in 38.7 seconds, with 13.2 seconds in Pose inference and 23.6 seconds in shuttle inference.
- In a 28-frame comparison around those contacts, full-frame 640-pixel inference returned boxes in 2 frames. A development crop returned boxes in 1 frame. Whole-frame 960-pixel inference returned boxes in all 28 frames, centred at two near-stationary locations. None of the three configurations recovered a scored contact.
- Across the seven public singles and broadcast serve windows, Pose matched one serve 33.3 ms from its label. These windows only score times immediately around each serve. They cannot establish precision or count accuracy for an entire rally. On the rendered control, YOLO shuttle matched both serves with 33.3 ms median absolute error. The replay worker matched both with zero error. The control uses a static background with no arm-motion evidence.
- Carry TrackNet direction change forward as the reference for real-footage experiments. Keep YOLO Pose as a cue to test without requiring it for every contact. Keep the existing worker for replay and retain the release gates for both stats. The experiment only produces image-space observations, so it contributes no timing calibration or metric geometry for speed.

### Local YOLO preview

The opt-in Vite preview runs one or both models when a local presentation recording opens. The server is bound to loopback and accepts recording data from its own origin. It probes and analyzes a bounded prefix and sends its observed frame counts and presentation-time proposals to the replay workspace. Replacing a recording or clearing it cancels its run. This allows inspection of the experimental output while the normal replay worker retains its own qualification state. [Launch commands](../../DEVELOPMENT.md#launch-the-local-yolo-preview)

Chrome exercised the recording picker with the rendered two-serve control. Playback started during the scan. The real model runs reported 120 frames, with zero Pose candidates, two shuttle candidates and zero fused candidates. A separate run cleared the session during analysis and verified removal of the temporary recording. The standard production build completed with the preview disabled.

## Handoff

Contact detection, evidence export and the replay states are implemented. Contact results from the current visual worker are marked as development evidence. Evaluate temporal shuttle tracking against both contact labels and independently marked shuttle positions and visibility near serves, returns and landings. A qualified capture mode, automatic flight-plane and cork evidence, and independent same-shot speed measurements are still needed for the speed release. Keep recordings, labels and reports outside Git.
