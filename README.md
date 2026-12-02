# SmartSmash

SmartSmash analyzes badminton from one phone or pocket-camera recording. The desktop browser prototype detects the court and net, estimates movement for players on the half nearest the camera, and estimates active-play time. Contact counts are experimental, and smash speed stays unavailable until a recording supplies verified capture timing and flight geometry. The same replay runs offline in the Android preview. A local Pipeline Builder and a native viewer support algorithm R&D on Windows.

## Start here

- [Project goals](GOALS.md) captures the app brief and initial success criteria.
- [Current status](docs/status.md) records the verified baseline and next milestone.
- [Automatic analysis plan](docs/plans/automatic-court-analysis.md) covers the active-court milestone and the steps toward player tracking, rally analysis and validated speed.
- [Algorithm and workflow improvement plan](docs/plans/algorithm-improvements.md) sets the phased order for upcoming algorithm work. It starts with the labeled baseline in the [algorithm benchmark plan](docs/plans/algorithm-benchmarks.md).
- [Development plan](PLANS.md) describes how to plan and verify later work.
- Copy the graph engine into another TypeScript project. [Flow engine](src/flow/README.md) · [Badminton pipeline and host contracts](src/analysis/badminton/README.md)
- Trace the recording and review workflows and look up the calculation inputs, outputs, and fixtures. [Architecture](docs/architecture.md) · [Algorithm contracts](docs/algorithms.md)
- Find the repository instructions, custom agents and shared skills for your client. [Codex setup](docs/codex-setup.md) · [Gemini setup](docs/gemini-setup.md) · [Claude Code setup](docs/claude-setup.md)
- [Prompt examples](PROMPTS.md) provides starting points for planning, implementation, and review.
- [Local workflows and document tools](docs/local-setup.md) covers the optional Project Starter plugin, a combined local check, and tools for Word, PDF, PowerPoint, and Excel.

## Development

Open the Git root in your editor, Codex, Antigravity, or Claude Code. Check the working branch and local edits before starting.

```powershell
git status --short --branch
git log -1 --oneline
```

Keep original videos in a private folder outside the repository. The [measurement fixtures](docs/plans/first-measurement.md#3-implement-the-measurement-contract-and-fixtures) support development of physical speed measurement.

Use Node.js 24 LTS, npm, and installed Google Chrome. The fixture generator needs FFmpeg with `libx264` and FFprobe on the path. Dependency versions are pinned in [package.json](package.json).

```powershell
npm ci
npm run fixture:browser
npm run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite, choose **Load local file**, and select an H.264 MP4. Analysis starts automatically and runs locally. The desktop preview supports regular and fragmented MP4 files with a fixed orientation, up to 1080p, 128 MiB and 30,000 frames. Use a fixed rear view that clearly shows the court lines. If the video gives insufficient or ambiguous evidence, SmartSmash explains which result is unavailable and lets you review the video.

Choose **Play** beside the timeline to watch at the original rate while analysis runs. Use the timeline or frame number to inspect individual frames. Near-side player tracking runs once after court detection. When it finishes, the map and distances follow the displayed frame, with coverage for each estimated distance. The first development run downloads and verifies the player model. The build serves the model and its WebAssembly runtime with the app. [Object Detector model](https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0)

For development of the speed calculation, expand **Synthetic measurement tools**. Select `.tmp/browser-fixtures/synthetic-smashes.mp4` and its matching `synthetic-smashes.timing.json`, then choose **Open recording**.

For a fixture rehearsal, use frame 1 to mark the target's four corners and the two ends of the blue check length. Enter 5.28 m for width, 2.48 m for height, and 2.00 m for the check length. Mark both orange landmarks on the target at frame 1 and again at frame 100. At frame 17, add the first shot and recheck the orange landmarks near it. Use frames 17 and 18 as the pre-contact and departure bounds, then mark the white cork centre on frames 18–24. Evaluate the shot and finish the review to see about 252 km/h. The [fixture coordinates](tests/fixtures/browser-v1.json) also describe the other shots.

The original manual rally reviewer is available after opening a synthetic fixture with its timing manifest. The [rally review guide](docs/plans/rally-analysis-ui.md#review-sequence) covers those annotation tools. Automatic rally intervals and contact events are experimental and still need validation on labeled match footage. [Automatic active-play timing](#automatic-active-play-timing)

Choose **Open link** to analyze a direct HTTPS MP4 or add a YouTube reference. A reference can hold bookmarks and an authorized local MP4 for automatic analysis. **Development annotations** holds the reference labeling tools. Direct video links accept AVC MP4 files up to 16 MiB. The optional timing manifest is for synthetic fixtures. [Video link import](docs/plans/video-link-import.md)

Run the checks from the repository root.

```powershell
npm run typecheck
npm run test:unit
npm run test:e2e
npm run build
```

The browser suite generates its own recording and starts its own local server on port 4173. It covers the app and the Pipeline Builder page. Once the fixture exists, `npx playwright test --workers=1` reruns the suite without regenerating it. Generated media in `.tmp/browser-fixtures/` stays out of Git. The [first measurement plan](docs/plans/first-measurement.md#exact-calculation-and-adapter-fixtures) describes the expected results. [When to run each check](AGENTS.md#commands)

The Git remote `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). After verification, push the completed topic branch, merge it directly into `main`, and push `main` to `origin`. See the [commit and push workflow](AGENTS.md#git-and-delegation) for the trailer and verification steps.

## Browser and Android previews

Build and serve the browser preview on this computer.

```powershell
npm run build
npm run preview -- --host 127.0.0.1 --port 4180
```

Build the offline Android test package with a Java 17 or 21 JDK, Android SDK Platform 36, and Build Tools 35.0.0. Set `JAVA_HOME` or `SMARTSMASH_JAVA_HOME` to the JDK. The build accepts `ANDROID_HOME` or `ANDROID_SDK_ROOT` and also checks the standard Windows SDK location.

```powershell
npm run apk
```

Install `.tmp/deliverables/SmartSmash-preview.apk` on the test phone, open **SmartSmash Preview**, and tap **Load local file** to choose an MP4 from the phone. The APK is debug-signed and runs offline. Local decoding depends on the device’s WebView support for H.264 via WebCodecs. [Android preview decision](docs/decisions/0003-package-the-android-preview.md)

## Local Pipeline Builder

On Windows, install Node.js 24 and desktop Google Chrome, then launch the builder.

```powershell
npm.cmd ci
npm.cmd run rd:pipeline
```

The launcher opens a dedicated Chrome window and serves the builder on loopback. The first launch prepares the verified player model and its local runtime. Close the window to end the session.

The builder opens with the near-side player graph already connected. You can edit the graph before loading a recording. Add a node and connect an output to a compatible input by dragging between ports or choosing the connection in the inspector. Use **Save workspace** to keep the graph and display layout. **Open workspace** also accepts existing SmartSmash graph JSON.

Load a local AVC recording, run the graph and select a step in the canvas or **Execution Gantt**. The inspector follows that step or port. The viewer can show its court evidence, person boxes, or tracks against the source frame. **Export diagnostics** saves the run's node statuses and timing. Gantt time is measured from the start of analysis, and the video timeline uses the recording's presentation time. [Pipeline Builder plan](docs/plans/rd-pipeline-builder.md)

## Local R&D viewer

From a Windows checkout with Node.js 24, FFmpeg and FFprobe on PATH and Python 3.10 available through the `py` launcher, install the project dependencies and launch the viewer. Desktop Google Chrome is used in the background for replay analysis.

```powershell
npm ci
npm run rd:viewer
npm run rd:viewer -- "D:\Videos\badminton.mp4"
```

The first launch installs Python dependencies into `.tmp/rd-venv` and downloads the same verified person model used by the app. Follow-up launches use the local environment and model. The viewer opens a desktop window and reads the recording locally. Use **Open video** to choose another file. Playback is silent. The viewer supports the local video formats and codecs its decoders can open.

Seek or step through the video to inspect person boxes, court lines, and the amber net overlay. A dashed net is projected from the floor fit. The court and net follow the same frame alignment. **Elapsed time**, **Shots played**, **Smash speed**, and **Player distances** follow the displayed frame. On supported AVC MP4s, elapsed time estimates active play, experimental shot counts use `~`, and near-side distances include tracking coverage. Smash speed requires verified capture timing and flight geometry. The viewer shows when that evidence is unavailable.

**Court map** shows the tracked players from above with their recent movement trails. It follows playback and paused seeks, uses the same players as the distance estimates, and leaves gaps in the trails when tracking loses a player.

**Person boxes** shows the tracked player name above a box when the displayed frame supports a clear match. Boxes without a matched track show the person detector's confidence.

Toggle either overlay while reviewing. Person inference can slow playback. Use **Rerun analysis** to test changes against the open video. Sampled pixels are cached in `.tmp/rd-court-cache` so a rerun can skip court-sample decoding. [Local viewer plan and checks](docs/plans/local-rd-viewer.md)

## Compare player detectors

Start the development app on Windows with Chrome installed. Exported run manifests include the source build fingerprint and the Git revision when available.

```powershell
npm.cmd run dev -- --host 127.0.0.1
```

Open `http://127.0.0.1:5173/?analysis=flow` and use **Load local file** with a supported AVC recording. The workspace is part of the development server only. Production and Android builds ignore the query parameter. Under **Player detector**, select **Near-side crop** and choose **Run analysis**. Choose **Pin as run A**, select **Full frame**, and run again. Both variants use the same EfficientDet model. Use **Previous sample** and **Next sample** to inspect detector boxes at the exact source frames. Switch between **Run A** and **Run B** at the same playhead and export each completed run with **Export run JSON**.

Use the source-linked foot-position labels described in the [benchmark plan](docs/plans/algorithm-benchmarks.md#score-player-movement). Prepare box labels on the original video with overlays hidden. Each labeled frame names its `frameId` and `timeUs` from the saved player sample plan and contains up to two near-side `boxes`. Each box has `x`, `y`, `width` and `height` in full source pixels. Use an empty array for a reviewed negative frame and add an optional `ignore` array for regions such as ambiguous occlusions. The label file also includes `schemaVersion: 1`, `sourceSha256`, `width` and `height`. Keep the recording, labels and reports outside Git.

```powershell
node scripts/benchmark-flow.mjs --video clip.mp4 --a smartsmash-flow-a.json --b smartsmash-flow-b.json --player-labels player-labels.json --box-labels box-labels.json
```

The scorer checks the frozen graph, recording, sample list and court evidence, then reports detection matches and downstream track accuracy. The runs and scores are development evidence. [Analysis flow plan](docs/plans/analysis-flow.md)

### Connect analysis stages

Under **Flow graph**, start with **Near-side players** or **Full badminton**. Open **Edit steps and connections** to add a step, select its algorithm and connect its inputs to matching outputs. Edit parameters on the step and use the graph diagnostics to resolve missing inputs or cycles. **Save graph JSON** stores the topology, algorithms and parameters. **Open graph JSON** loads it on the current recording. For graphs with multiple replay steps, the first replay step in the graph determines the displayed outputs.

The full preset includes court-guided net evidence, bright-motion shuttle candidates, source-linked shuttle paths, audio-supported return candidates and partial rally intervals. Try the **Projected net** algorithm when posts or tape are indistinct. Its overlay represents the fitted geometry. Choose **Shuttle candidates** or **Shuttle track** to inspect the exact samples. Rally intervals use presentation time and retain gaps. **Existing visual evidence** is available as a reference rally step for comparison with the separate graph stages.

## Automatic active-play timing

Open an AVC recording through **Load local file** or a direct MP4 link. The replay's **Elapsed time** estimates supported active play at the displayed frame. Rally analysis runs locally and publishes a reviewed prefix. **Export rally intervals** saves source-linked timestamps, frame IDs, evidence and excluded gaps as JSON.

Run this command to score a finished export against visual labels.

```sh
node scripts/benchmark-active-play.mjs --labels labels.json --result smartsmash-rally-intervals.json --tolerance-ms 250
```

Each entry in the labels file's `rallies` array supplies `startUs` and `endUs` as integer microseconds. Set a missing boundary to `null` and supply `supportedFromUs` or `supportedToUs` for that edge. [Timing basis and validation](docs/plans/automatic-active-play.md)

## Public reference checks

Use `curl`, FFmpeg, FFprobe, and installed Chrome. The download caches the open Collet files, checks each published MD5, and keeps media outside Git. The validation command measures the published centre-of-mass trace through the calculation core and checks that ordinary video import keeps the two clips outside the capture-time speed workflow.

```powershell
npm run fetch:reference
npm run validate:reference
```

The recordings and tables are in `.tmp/reference/collet-18142286/`, and the results are in `.tmp/reference/collet-validation.json`. The [reference validation plan](docs/plans/first-measurement.md#5-validate-reference-accuracy-and-the-owner-workflow) describes what these checks establish and what a paired speed comparison still needs.

## Replay baseline benchmark

Run the production browser replay against a local clip manifest with Node 24, FFmpeg and FFprobe on `PATH`, and desktop Chrome installed. The runner starts its own loopback preview, opens each clip through **Load local file**, and saves source-linked timelines, paired playback measurements, and available analysis exports. [Manifest format and benchmark workflow](docs/plans/algorithm-benchmarks.md#record-a-replay-baseline)

```powershell
npm ci
npm run build
node scripts/benchmark-replay.mjs --manifest .tmp/benchmarks/clips.local.json --out .tmp/benchmarks/baseline
```

Score the recorded court outline against landmarks marked on the original frame. [Court label format](docs/plans/algorithm-benchmarks.md#score-court-landmarks)

```powershell
node scripts/benchmark-court.mjs --report .tmp/benchmarks/baseline/report.json --clip rear-view --labels .tmp/benchmarks/court-labels.json
```

Score source-linked player positions and, for a measured walking clip, compare cumulative distance and coverage. [Player label format](docs/plans/algorithm-benchmarks.md#score-player-movement)

```powershell
node scripts/benchmark-players.mjs --report .tmp/benchmarks/baseline/report.json --clip rear-view --labels .tmp/benchmarks/player-labels.json
```

## Stroke detector benchmark

Use the development benchmark to compare detector timestamps against a reference on the same video. It reads presentation timestamps with FFprobe and emits a JSON report with the video hash, one-to-one precision and recall, and timing error. Use `--reference` and `--candidates` for strictly increasing arrays of presentation microseconds. For a reference with a static burned-in stroke counter, `--counter` accepts the crop as `width:height:x:y` and `--expected-count` checks the total extracted transitions. This supplies provisional labels for evaluation.

```powershell
npm run benchmark:strokes -- --video path/to/recording.mp4 --reference path/to/labels.json --candidates path/to/events.json --tolerance-ms 166.667
```

The optional `--trajectory` input runs the experimental direction-change baseline on CSV observations with zero-based `frame`, `x`, `y` and `confidence` columns. Use `--start-ms` and `--end-ms` to report results over the detector’s evaluated interval. Keep the video, annotations and generated reports local. [Automatic analysis verification](docs/plans/automatic-court-analysis.md#verification-and-handoff)

### Independent contact and rally labels

Export the frame timestamps and SHA-256 of the exact file to annotate. The first frame is index zero. All labels use normalized presentation microseconds.

```sh
npm run benchmark:strokes -- --video path/to/recording.mp4 --frame-times
npm run benchmark:strokes -- --video path/to/recording.mp4 --rally-labels path/to/labels.json --candidates path/to/events.json --tolerance-ms 67
```

A label file uses this structure. Replace the example hash with the value from the frame-time export.

```json
{
  "schemaVersion": 1,
  "sourceSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "reviewedRanges": [{ "startUs": 0, "endUs": 3000000 }],
  "rallies": [{
    "startUs": 500000,
    "endUs": 1800000,
    "completeness": "complete",
    "contacts": [
      { "timeUs": 500000, "earliestUs": 466667, "latestUs": 500000, "kind": "serve" },
      { "timeUs": 1100000, "earliestUs": 1066667, "latestUs": 1133333, "kind": "return" }
    ]
  }]
}
```

- Review the original picture and audio with the model and any burned-in counter hidden. Use `reviewedRanges` only where the play state and contact labels can be evaluated. Leave occlusion or a camera cut outside those ranges when it could conceal a contact. A fully reviewed segment with no play can have an empty `rallies` array.
- Give each contact a best timestamp and an inclusive plausible bracket, all within one reviewed range. Use `partial` when the serve, end or part of the rally is unknown. Rally bounds are inclusive for contact assignment, so a terminal strike counts. A complete rally requires its serve at the start. Timestamp matching uses the best timestamp and the supplied tolerance. The bracket records labeling uncertainty.
- The report uses one-to-one matches, minimizing total timestamp error among assignments with the most matches. An early or late detection matched to a reference inherits that rally for count scoring. Unmatched detections fall in the rally or dead time at their own timestamp. Count error applies to reviewed footage in the selected window. Exact-rally statistics use complete rallies fully inside that window.
- Run multiple tolerances to see how much the results depend on frame selection. Compare `--trajectory` and `--candidates` against the same label file before judging a detector. The [implementation plan](docs/plans/automatic-replay-measurements.md) defines the held-out evaluation.

Use **Export rally intervals** in the recording workspace to save the worker’s experimental contact events and their evidence. Score the export against the exact source file and independent labels.

```sh
npm run benchmark:strokes -- --video path/to/recording.mp4 --rally-labels path/to/labels.json --contact-export path/to/smartsmash-rally-intervals.json --tolerance-ms 67
```

### YOLO contact experiments

Install Python 3.10 and make FFmpeg and FFprobe available on PATH. Create a local environment and download trusted checkpoints into `.tmp/models`. The example uses the [Ultralytics YOLO11n Pose checkpoint](https://github.com/ultralytics/assets/releases/tag/v8.3.0) and the [Good-Badminton YOLO11s shuttle checkpoint](https://github.com/yo-WASSUP/Good-Badminton/releases/tag/v0.1.0).

```powershell
python -m venv .tmp/yolo-venv
.tmp/yolo-venv/Scripts/python.exe -m pip install torch==2.8.0 torchvision==0.23.0 ultralytics==8.3.230
.tmp/yolo-venv/Scripts/python.exe scripts/yolo-contact-observations.py --video path/to/recording.mp4 --pose-model .tmp/models/yolo11n-pose.pt --shuttle-model .tmp/models/yolo11s-ball.pt --output .tmp/yolo-observations.json
npm run benchmark:strokes -- --video path/to/recording.mp4 --rally-labels path/to/labels.json --yolo-observations .tmp/yolo-observations.json --tolerance-ms 67
```

- Omit either model to extract its counterpart on its own. With both weights, the benchmark scores `yolo-pose`, `yolo-shuttle` and `yolo-pose-shuttle` on the same ranges. Use `--yolo-mode` to score one of those variants.
- Add `--trajectory` with a TrackNet CSV from the same recording and positions in full-frame source pixels for the legacy direction-change and `trajectory-yolo-pose` fusion scores. In a separate run, use `--contact-export` for the existing SmartSmash worker score. Use identical labeled ranges, frame limits and tolerances for comparison.
- Use `--start-frame` and `--end-frame` for an inclusive extraction range. Whole-frame decoding is the default. Use `--crop X:Y:WIDTH:HEIGHT` and `--image-size` to test preprocessing separately. The report records the model hashes, evaluated span, frames with model observations and running time. A detected box is model output and needs position labels before it can be credited as a correct shuttle observation.
- Keep the checkpoints, recordings and experiment outputs local. The standard web and Android builds have no Python or YOLO dependency.

### Launch the local YOLO preview

Use the Python environment and checkpoints from the YOLO contact experiments. Set either checkpoint to run just its model or set both to compare pose, shuttle and fusion in the same recording.

```powershell
$env:SMARTSMASH_YOLO_PYTHON = (Resolve-Path .tmp/yolo-venv/Scripts/python.exe).Path
$env:SMARTSMASH_YOLO_POSE_MODEL = (Resolve-Path .tmp/models/yolo11n-pose.pt).Path
$env:SMARTSMASH_YOLO_SHUTTLE_MODEL = (Resolve-Path .tmp/models/yolo11s-ball.pt).Path
npm run dev:yolo
```

Open `http://127.0.0.1:4191/` and choose **Load local file**. YOLO analyzes up to the first 120 frames by default. Set `SMARTSMASH_YOLO_FRAMES` to an integer from 1 to 900 before launch to change the limit. The preview handles recordings up to 1 GB and keeps its processing on the computer that runs the browser and server. The experiment reports candidate contacts and leaves the replay's accuracy and speed requirements in place.

## Paired smash speed benchmark

Score each recording setup separately. Pair each candidate with an independently measured cork-centre path speed for the same shot, from 15 to 45 ms after contact onset. Keep every eligible attempt in the file, including attempts the app withheld. Treat low-rate, unknown-retime and off-plane controls as deliberate invalid inputs. Use independent clock, camera calibration and contact alignment records to prepare the pairs. [Validation plan](docs/plans/automatic-replay-measurements.md)

```sh
node scripts/benchmark-speed.mjs --pairs path/to/paired-smash-measurements.json
```

```json
{
  "schemaVersion": 1,
  "metricVersion": "plane-cork-15-45ms-v1",
  "recordingSetup": "Example 240 fps side-on setup",
  "attempts": [{
    "sourceSha256": "0000000000000000000000000000000000000000000000000000000000000000",
    "impactPresentationUs": 2533333,
    "session": "session-a",
    "reference": { "kmh": 216, "uncertaintyKmh": 3 },
    "estimate": {
      "sourceSha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "metricVersion": "plane-cork-15-45ms-v1",
      "nominalKmh": 218,
      "lowerKmh": 211,
      "upperKmh": 226
    }
  }]
}
```

Use `estimate: null` for an abstention. For a deliberately invalid control, use `reference: null` and record `controlReason`. The report includes coverage, speed error and bias, overlap with independent uncertainty, measured range widths and false measurements on invalid controls. Its thresholds score the supplied cohort and rely on verified reference provenance.
