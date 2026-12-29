# SmartSmash development guide

## Development

Use Node.js 24, npm, Git, Python 3.11+ with pip and desktop Google Chrome. The first `npm ci` needs network access to fetch the [pinned Sandbox source](integrations/smartflow-desktop/sandbox.lock.json) and a local Zig 0.14.1 compiler. It builds and checks the WebAssembly module used by both browser entry points and the offline Android preview. Run these commands from the repository root.

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL printed by Vite, choose **Load local file**, and select an H.264 MP4. A fixed camera behind the baseline with visible court lines works best. Press **Play** while analysis runs, or pause and step through individual frames.

The desktop preview accepts regular and fragmented MP4s with a fixed orientation, up to 1080p, 128 MiB and 30,000 frames. The first development run downloads and verifies the player model. The packaged app includes the model and its WebAssembly runtime. [Model details](https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0) · [Build the offline Android preview](#browser-and-android-previews)

<details>
<summary>Other inputs, synthetic fixtures and contributor checks</summary>

Keep original recordings in a private folder outside the repository. To generate the synthetic fixtures, install FFmpeg with `libx264` and FFprobe on your path, then run `npm run fixture:browser`.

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

The browser suite generates its own recording and starts its own local server on port 4173. It covers SmartSmash replay and SmartFlow. Once the fixture exists, `npx playwright test --workers=1` reruns the suite without regenerating it. Generated media in `.tmp/browser-fixtures/` stays out of Git. The [first measurement plan](docs/plans/first-measurement.md#exact-calculation-and-adapter-fixtures) describes the expected results. [When to run each check](AGENTS.md#commands)

The Git remote `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). After verification, push the completed topic branch, merge it directly into `main`, and push `main` to `origin`. See the [commit and push workflow](AGENTS.md#git-and-delegation) for the trailer and verification steps.

</details>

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

## Native SmartFlow editor

Start with the [development setup](#development). The install checks the WebAssembly SHA-256 digest and ABI. The compiler wheel installs under `.tmp/smartflow/`. Set `SMARTFLOW_ZIG` to an existing Zig 0.14.1 executable to skip that download. The [preparation script](scripts/prepare-sandbox.mjs) also builds `@smartflow/sdk` into `node_modules` using the pinned checkout and the project TypeScript compiler. A cached checkout and WebAssembly module work offline with installed dependencies. If you skip install scripts or update the pin, run `npm run sandbox:prepare` before using Vite, TypeScript or tests.

The native editor also needs Windows x64, Visual Studio 2022 with C++ desktop tools, CMake 3.23+, Qt 6.5+ for MSVC, desktop Chrome, FFmpeg and FFprobe. Set `QT_ROOT` to the Qt kit if it differs from `C:/Qt/6.11.1/msvc2022_64`.

```powershell
npm.cmd run smartflow:desktop
npm.cmd run smartflow:desktop -- --recording "D:\matches\game.mp4" --graph "D:\matches\review.sandbox.workspace.json"
```

The first launch builds and installs the pinned SDK locally and builds the host. The launcher selects the SDK's Windows Qt plugin. Use **Open recording** and **Run pipeline**. The initial **Court (FFmpeg)** preset uses a separate sampler. For exchange choose **Near side**, **Full badminton**, **Shuttle comparison** or **Flight laboratory**. The optional [experiment models](docs/flight-lab.md) need local setup. Browser-backed steps each open a fresh headless Chrome process. Expect longer runs than in the browser editor.

Export a single graph or workspace from Windows. In Chrome use **File → Open workspace** or **Analysis workflow → Import workflow JSON**. After editing, use **File → Export Sandbox workspace** to keep node positions or **Analysis workflow → Export Sandbox graph** for wiring alone. Open the copy in Windows. The browser-only Results panel is omitted. Projects, nested components and the Windows-only FFmpeg method have no browser equivalent. Keep older version 1 files as originals and open them in Chrome to export a version 2 copy. Continue using the browser format for incomplete drafts.

If Qt reports that only the Windows platform plugin is available, use the launcher above. It selects `windows` and the installed SDK’s `bin/platforms/qwindows.dll` for this process. An inherited `offscreen` setting can prevent a direct host launch. The launcher accepts absolute paths and paths relative to the repository root.

See the [integration checklist](docs/plans/sandbox-engine.md) for version changes, verification and rollback.

<a id="local-pipeline-builder"></a>

## Local SmartFlow

The [shuttle and flight lab guide](docs/flight-lab.md) covers the optional model setup, local comparison presets, reviewed labels, capture and ranking checks, and local leaderboard simulation. Run `node scripts/benchmark-flight.mjs --synthetic` to check the four reconstruction models without footage or model downloads.

On Windows, install the [development prerequisites](#development), then open the browser editor from the SmartSmash repository.

```powershell
npm.cmd ci
npm.cmd run smartflow
```

The launcher opens a dedicated Chrome window and serves SmartFlow on loopback. The first launch prepares the verified player model and its local runtime. Closing the window ends the session. On the next launch, SmartFlow restores your workflow, step positions, pan, zoom, selected step and panel layout automatically. Reopen the recording to run the workflow again.

Open **Analysis workflow** to choose **Near-side players**, **Full badminton**, **Shuttle comparison**, **Flight laboratory** or a saved workflow. Choose **Import workflow JSON** in that menu to open a workflow file and add it to your local library. Choose **Export workflow JSON** to download the current workflow. The first time you export a custom workflow, give it a name so you can select it again. The file contains the steps, algorithms, settings and connections.

You can edit the workflow before loading a recording. Right-click where you want a step in the **Workflow editor** and choose it from the list. Connect an output to a compatible input by dragging between ports or choosing the connection in the inspector. To remove a step and its connections, click the step and press **Delete**. **Undo** restores both.

Use **File → Save workspace** to include the workflow, step positions, selected step, pan, zoom and panel layout in one file. **File → Open workspace** also accepts existing workflow JSON files. If opening a workspace or switching workflows replaces an edit you need, use **Undo** to restore the previous workflow and step positions during the same session.

Choose **File → Open recording…**, select a local AVC recording and click **Run workflow**. The same button changes to **Cancel workflow** during the run. After the run ends, **File → Export diagnostics** saves each step’s status and timing. Gantt time is measured from the start of the workflow run, and the video timeline uses the recording’s presentation time. [SmartFlow plan](docs/plans/rd-pipeline-builder.md)

The **Frame viewer** follows the step you select in the editor or **Execution Gantt**. Select **Open recording** for the original picture. Choose **Results** in a panel’s display dropdown to see player distances, coverage and the court map for the current video frame. To keep the existing panels open, choose **Add Results panel** under **Open alongside** in the same dropdown. SmartFlow remembers the arrangement when you reopen it.

While inspecting **Align frames** or **Detect players**, the viewer shows person boxes on sampled frames and player labels wherever the connected tracker has a supported position. Choose **Nearest frame with boxes** to jump to the closest processed frame with a detection. **Previous sample** and **Next sample** step through the selected step’s samples. If a custom workflow connects multiple detectors to the same alignment, select the detector you want to inspect.

### Compare algorithms on the same recording

Select **Full badminton** under **Analysis workflow** to see both detector steps. Select the **Detect players** or **Detect shuttle** step, choose an **Algorithm** in the step inspector, then click **Run workflow**. The step keeps its connections and its title shows the selected algorithm. Select the step and use **Previous sample** and **Next sample** in the frame viewer to review its output. Switch the algorithm and run again on the same recording.

| Step | Algorithms to compare |
| --- | --- |
| Detect players | EfficientDet Lite0 on the near-side crop, EfficientDet Lite0 on the full frame, or YOLO11n Pose on the full frame |
| Detect shuttle | Bright motion, YOLO11s shuttle, TrackNet V3 or WASB badminton |
| Track shuttle | Observed flight paths or Kalman association |
| Detect contacts | Visual changes, optional cue fusion or the original player and audio method |
| Refine shuttle near contacts | Native windows around proposals or detected events |
| Classify shots | Image trajectory rules |
| Reconstruct flight | Straight vertical lane, free gravity, free drag or net crossing with drag |
| Find contact candidates | YOLO pose motion, YOLO shuttle flight, or YOLO pose + shuttle |

For contact experiments, choose **Find contact candidates** with the desired algorithm in **Choose a step**, click **Add step**, and connect its **frames** input to the **Sample frames** output (`samples.plan` in the presets) in the inspector. Run the workflow and select the new step to review possible contact times. When the connected frame plan has no shuttle samples, as in **Near-side players**, the step samples the recording itself at its **Sample period without a shuttle plan (µs)** setting, 32,000 by default. Player and shuttle detection also work as parallel branches when you add a second algorithm and give it the same inputs.

SmartFlow looks for the YOLO Python environment and checkpoints in `.tmp/yolo-contact-lab/{.venv,models}` or the [YOLO experiment setup](#yolo-contact-experiments). To use a different installation, set `SMARTSMASH_YOLO_PYTHON`, `SMARTSMASH_YOLO_POSE_MODEL` or `SMARTSMASH_YOLO_SHUTTLE_MODEL` before launching SmartFlow. Only the selected checkpoints need to be installed. The local process runs inference on the workflow's sampled frames.

## Local R&D viewer

For the Windows viewer, install the [development prerequisites](#development), put FFmpeg and FFprobe on PATH and make Python 3.10 available separately through the `py` launcher. Then install the project dependencies and launch the viewer. Desktop Google Chrome is used in the background for replay analysis.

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

Open `http://127.0.0.1:5173/?analysis=flow` and use **Load local file** with a supported AVC recording. The workspace is part of the development server only. Production and Android builds ignore the query parameter. Under **Player detector**, select **Near-side crop** and choose **Run workflow**. Choose **Pin as run A**, select **Full frame**, and run again. Both variants use the same EfficientDet model. Use **Previous sample** and **Next sample** to inspect detector boxes at the exact source frames. Switch between **Run A** and **Run B** at the same playhead and export each completed run with **Export run JSON**.

Use the source-linked foot-position labels described in the [benchmark plan](docs/plans/algorithm-benchmarks.md#score-player-movement). Prepare box labels on the original video with overlays hidden. Each labeled frame names its `frameId` and `timeUs` from the saved player sample plan and contains up to two near-side `boxes`. Each box has `x`, `y`, `width` and `height` in full source pixels. Use an empty array for a reviewed negative frame and add an optional `ignore` array for regions such as ambiguous occlusions. The label file also includes `schemaVersion: 1`, `sourceSha256`, `width` and `height`. Keep the recording, labels and reports outside Git.

```powershell
node scripts/benchmark-flow.mjs --video clip.mp4 --a smartsmash-flow-a.json --b smartsmash-flow-b.json --player-labels player-labels.json --box-labels box-labels.json
```

The scorer checks the frozen graph, recording, sample list and court evidence, then reports detection matches and downstream track accuracy. The runs and scores are development evidence. [Analysis workflow plan](docs/plans/analysis-flow.md)

### Connect analysis stages

Under **Workflow editor**, start with **Near-side players** or **Full badminton**. Open **Edit steps and connections** to add a step, select its algorithm and connect its inputs to matching outputs. Edit parameters on the step and use the workflow diagnostics to resolve missing inputs or cycles. **Save workflow JSON** stores the topology, algorithms and parameters. **Open workflow JSON** loads it on the current recording. For workflows with multiple replay steps, the first replay step determines the displayed outputs.

The full preset includes court-guided net evidence, bright-motion shuttle candidates, source-linked shuttle paths and partial rally intervals. The contact detector requires synchronized audio. To enable it, add **Audio transients**, connect the recording to its source input, and connect its transients output to the audio input on **Contact detection**.

Try the **Projected net** algorithm when posts or tape are indistinct. Its overlay represents the fitted geometry. Choose **Shuttle candidates** or **Shuttle track** to inspect the exact samples. Rally intervals use presentation time and retain gaps. **Existing visual evidence** is available as a reference rally step for comparison with the separate graph stages.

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

The report includes the first playable frame, first visible shuttle and rally marker when present, first complete rally when supported, the nearest-rank p95 of the requested seeks in milliseconds, and the maximum renderer JavaScript heap observed at 250 ms intervals where available. This heap sample excludes worker, decoder and accelerator memory. Keep the same seek list for each comparison. With only three seeks, p95 is the slowest of the three.

<details>
<summary>Run a replay baseline and score court and player estimates</summary>

Run the production browser replay against a local clip manifest with the [development prerequisites](#development) and FFmpeg and FFprobe on `PATH`. The runner starts its own loopback preview, opens each clip through **Load local file**, and saves source-linked timelines, paired playback measurements, and available analysis exports. [Manifest format and benchmark workflow](docs/plans/algorithm-benchmarks.md#record-a-replay-baseline)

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

</details>

## Stroke detector benchmark

<details>
<summary>Score contact events, prepare labels and run YOLO experiments</summary>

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

</details>

## Paired smash speed benchmark

<details>
<summary>Prepare paired measurements and score speed estimates</summary>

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

</details>

## Project documentation

| Contributor goal | Read |
| --- | --- |
| See what works today and what comes next | [Current status](docs/status.md) · [Project goals](GOALS.md) · [Automatic analysis plan](docs/plans/automatic-court-analysis.md) |
| Understand or reuse the analysis engine | [Architecture](docs/architecture.md) · [Algorithm contracts](docs/algorithms.md) · [SmartFlow engine](src/flow/README.md) · [Badminton stages](src/analysis/badminton/README.md) |
| Improve or benchmark a detector | [Algorithm improvement plan](docs/plans/algorithm-improvements.md) · [Benchmark plan](docs/plans/algorithm-benchmarks.md) |
| Contribute a change | [Development plan](PLANS.md) · [Local workflows](docs/local-setup.md) · [Prompt examples](PROMPTS.md) |
| Set up a coding assistant | [Codex](docs/codex-setup.md) · [Antigravity](docs/antigravity-setup.md) · [Claude Code](docs/claude-setup.md) · [Shared workflow and checks](docs/agents/workflow.md) |
