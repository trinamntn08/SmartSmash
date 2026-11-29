# SmartSmash

SmartSmash analyzes badminton from one phone or pocket-camera recording. The desktop browser prototype detects the court and estimates movement for players on the half nearest the camera.

## Start here

- [Project goals](GOALS.md) captures the app brief and initial success criteria.
- [Current status](docs/status.md) records the verified baseline and next milestone.
- [Automatic analysis plan](docs/plans/automatic-court-analysis.md) covers the active-court milestone and the steps toward player tracking, rally analysis and validated speed.
- [Development plan](PLANS.md) describes how to plan and verify later work.
- Trace the recording and review workflows and look up the calculation inputs, outputs, and fixtures. [Architecture](docs/architecture.md) · [Algorithm contracts](docs/algorithms.md)
- [Codex setup](docs/codex-setup.md) documents repository instructions, custom agents, and skills.
- [Prompt examples](PROMPTS.md) provides starting points for planning, implementation, and review.

## Development

Open the Git root in your editor or Codex. Check the working branch and local edits before starting.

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

Open the local URL printed by Vite, select an H.264 MP4 and choose **Open recording**. Analysis starts automatically and runs locally. The desktop preview supports regular and fragmented MP4 files with a fixed orientation, up to 1080p, 128 MiB and 30,000 frames. Use a fixed rear view that clearly shows the court lines. If the video gives insufficient or ambiguous evidence, SmartSmash explains which result is unavailable and lets you review the video.

Choose **Play recording** to watch at the original rate while analysis runs. Pause to inspect individual frames. Near-side player tracking runs once after court detection. When it finishes, the map and distances follow the playhead, with coverage for each estimated distance. The first development run downloads and verifies the player model. The build serves the model and its WebAssembly runtime with the app. [Object Detector model](https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0)

For development of the speed calculation, choose **Open demo recording**. The demo includes the recording and its timing manifest. You can also select `.tmp/browser-fixtures/synthetic-smashes.mp4` and its matching timing file under the optional synthetic measurement tools.

For a fixture rehearsal, use frame 1 to mark the target's four corners and the two ends of the blue check length. Enter 5.28 m for width, 2.48 m for height, and 2.00 m for the check length. Mark both orange landmarks on the target at frame 1 and again at frame 100. At frame 17, add the first shot and recheck the orange landmarks near it. Use frames 17 and 18 as the pre-contact and departure bounds, then mark the white cork centre on frames 18–24. Evaluate the shot and finish the review to see about 252 km/h. The [fixture coordinates](tests/fixtures/browser-v1.json) also describe the other shots.

The original manual rally reviewer is available in the development demo. The [rally review guide](docs/plans/rally-analysis-ui.md#review-sequence) covers those annotation tools. Automatic stroke and rally event detection are later milestones.

Choose **Open link** to analyze a direct HTTPS MP4 or add a YouTube reference. A reference can hold bookmarks and an authorized local MP4 for automatic analysis. **Development annotations** holds the reference labeling tools. Direct video links accept AVC MP4 files up to 16 MiB. The optional timing manifest is for synthetic fixtures. [Video link import](docs/plans/video-link-import.md)

Run the checks from the repository root.

```powershell
npm run typecheck
npm run test:unit
npm run test:e2e
npm run build
```

The browser suite generates its own recording and starts its own local server. Generated media in `.tmp/browser-fixtures/` stays out of Git. The [first measurement plan](docs/plans/first-measurement.md#exact-calculation-and-adapter-fixtures) describes the expected results.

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

Install `.tmp/deliverables/SmartSmash-preview.apk` on the test phone, open **SmartSmash Preview**, and tap **Open demo recording**. The APK is debug-signed and bundles the same review UI and synthetic demo. The [Android preview decision](docs/decisions/0003-package-the-android-preview.md) describes the asset route and remaining device validation.

## Public reference checks

Use `curl`, FFmpeg, FFprobe, and installed Chrome. The download caches the open Collet files, checks each published MD5, and keeps media outside Git. The validation command measures the published centre-of-mass trace through the calculation core and checks that ordinary video import keeps the two clips outside the capture-time speed workflow.

```powershell
npm run fetch:reference
npm run validate:reference
```

The recordings and tables are in `.tmp/reference/collet-18142286/`, and the results are in `.tmp/reference/collet-validation.json`. The [reference validation plan](docs/plans/first-measurement.md#5-validate-reference-accuracy-and-the-owner-workflow) describes what these checks establish and what a paired speed comparison still needs.

## Stroke detector benchmark

Use the development benchmark to compare detector timestamps against a reference on the same video. It reads presentation timestamps with FFprobe and emits a JSON report with the video hash, one-to-one precision and recall, and timing error. Use `--reference` and `--candidates` for strictly increasing arrays of presentation microseconds. For a reference with a static burned-in stroke counter, `--counter` accepts the crop as `width:height:x:y` and `--expected-count` checks the total extracted transitions. This supplies provisional labels for evaluation.

```powershell
npm run benchmark:strokes -- --video path/to/recording.mp4 --reference path/to/labels.json --candidates path/to/events.json --tolerance-ms 166.667
```

The optional `--trajectory` input runs the experimental direction-change baseline on CSV observations with zero-based `frame`, `x`, `y` and `confidence` columns. Use `--start-ms` and `--end-ms` to report results over the detector’s evaluated interval. Keep the video, annotations and generated reports local. [Automatic analysis verification](docs/plans/automatic-court-analysis.md#verification-and-handoff)

The Git remote `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). After checks pass, record the branch in the commit message and push each commit to the matching GitHub branch. See the [commit and push workflow](AGENTS.md#git-and-delegation) for the trailer format and handoff details.
