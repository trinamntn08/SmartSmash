# Shuttle and flight lab

## Ordinary replay

Open **Load local file** with an original H.264 MP4. Play and seek while analysis runs. Use **Match summary** to inspect coverage, select a rally and check recording quality. A gap means that part of play could not be established. A dash or unavailable result does not mean zero. The observed trace resets at changes of shot or framing. Supported highlights play in source order. The JSON playlist refers back to the recording. A browser with the required media APIs can also export a silent derivative. Keep the original for any later timing analysis.

Session history is off by default. Enabling it stores summary data in this browser profile. Reanalysis updates a matching session in place. Select only your own eligible shots and keep different capture setups separate. Use the history controls to export, disable or delete records. Disabling retention leaves existing entries intact. There is no automatic player ownership, file recovery or cloud sync.

For qualified measurements the summary distinguishes a sole result, close contenders and a leader among comparable measurements. Overlapping uncertainty or separation of 3% or less leaves the order unresolved. Coverage needs an independently known eligible count. Never substitute the count of all serves and returns. These states can currently be exercised with controlled browser tests.

## Prepare the detectors

Follow the [development setup](../DEVELOPMENT.md#development) and launch [SmartFlow in Chrome](../DEVELOPMENT.md#local-smartflow). The [Windows editor](../DEVELOPMENT.md#native-smartflow-editor) also offers **Shuttle comparison** and **Flight laboratory** and runs their browser-backed steps in headless Chrome. The temporal models are optional, local research dependencies. No model is downloaded when a player opens a video. Use only assets you are authorized to use. Check the original [TrackNetV3](https://github.com/qaz812345/TrackNetV3), [web conversion](https://huggingface.co/jinergenkai/badminton-analysis-web) and [WASB badminton model zoo](https://github.com/nttcom/WASB-SBDT/blob/main/MODEL_ZOO.md) terms before use. Source licenses alone do not grant rights to publish trained weights or training data. No checkpoint is redistributed here.

```powershell
# TrackNetV3 requires only Python's standard library for setup.
python scripts/rd/prepare-temporal.py tracknet

# WASB conversion was exercised with Python 3.10, CPU PyTorch and ONNX opset 17.
py -3.10 -m venv .tmp/flight-lab/env
.tmp/flight-lab/env/Scripts/python.exe -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
.tmp/flight-lab/env/Scripts/python.exe -m pip install onnx==1.17.0 protobuf==5.29.5 PyYAML==6.0.3 numpy==2.2.6
.tmp/flight-lab/env/Scripts/python.exe scripts/rd/prepare-temporal.py wasb
npm.cmd run smartflow
```

[Setup script](../scripts/rd/prepare-temporal.py) pins the raw WASB source and configuration to revision `923462cacdeb3353b84ddebdedb3f4b7a8553b0f` and verifies SHA-256 before loading. Supply the original files in `.tmp/flight-lab` if an upstream provider needs interactive access. The worker independently verifies the following artifacts. A differing conversion requires investigation before use. The [YOLO environment and model paths](../DEVELOPMENT.md#yolo-contact-experiments) are separate.

| File | Expected SHA-256 |
| --- | --- |
| tracknet3_fp32.onnx | `c0a4248e4626cb14c90375d8304d710caff0ef039590db9e3f515908fb19c513` |
| wasb-badminton.pth | `2856e3712560afac2be340303b7ff0195894bdfdfd963dcb61df7c284d4b93c8` |
| wasb.onnx | `825bfc321eac9792d0e2302976c1b2d02997723a831913a68938b49974508515` |

The worker uses ONNX Runtime Web 1.31.1 from the lockfile. Only the local development and SmartFlow hosts supply allowlisted files. Run one temporal inference at a time to bound memory. Prefer WebGPU when a hardware adapter initializes, or set Backend to 1 for single-threaded WebAssembly. A missing model, incompatible checksum or timeout is an explicit failure. Fix that branch and rerun. Begin with a short clip because model costs can far exceed recording duration.

## Run comparisons

1. Load a local MP4 once. Choose **Analysis workflow → Shuttle comparison**. Run the workflow and inspect the same paused frames across bright motion, YOLO11s shuttle, TrackNet V3 and WASB. Each has an observed-path and Kalman branch. Save the original diagnostics before editing. Missing optional capabilities can leave a branch unavailable. Review the reason in that step.
2. Select a detector. Compare full frame (crop 0) to court plus overhead margin (1). Keep the 32,000 µs shared sampling plan fixed. Model input is 512 × 288 RGB. TrackNet uses eight frames, a per-window median background, unit normalization and five zero channels. WASB uses three letterboxed frames with ImageNet channel normalization and sigmoid output. Peak heatmap strength is a model score. It has no probability calibration. Threshold spans 0–1, default 0.5. Overlap spans 0–7 or 0–2 respectively. The more central estimate wins, the last frame pads a short tail and only real frame IDs are published. Windows reset at cuts, invalid alignment and large gaps. Reverse the crop and padding to recover oriented pixel centers.
3. Compare association. The observed path confirms 64 ms of motion with at most 36 seed observations and a 112 ms link limit. The earlier four-point limit rejected high cadences. Existing workflow IDs still load. Compare exports only at matching source-code fingerprints. Kalman uses timestamped position, velocity, alignment and uncertainty. Set detection weight to 0 for proximity, 1 for score or 0.3 for fusion within valid gates. Compare covariance and width scaling. Gate spans 1–12 standard deviations and pixel noise 0.1–50. A prediction can explain a missed frame but never supplies a measurement.
4. Choose **Flight laboratory**. Change the shuttle detector to bright motion for a model-free pass. Inspect the contact branch and compare visual turns with optional player, motion and audio cues. Connect player tracks, YOLO proposals, play evidence or AAC transients as needed. The legacy player-and-audio method requires both. Side remains unknown without adequate support. The classifier uses observed departure in image widths/s. Test its smash threshold between 0.4 and 10 (default 1.15). Classes include serve, drive, clear, drop, smash, half-smash, other and unknown. The output is a hypothesis.
5. The native branch unions contact windows, decodes full-resolution frames with sync pre-roll, finds bright-motion candidates and checks turns again. Defaults are 160 ms before and 620 ms after with a 6,000-frame budget. Change the window or connect proposals to test missed strikes. Compare coarse and refined contacts separately. The four fit steps use the same coarse track and contacts by default. To compare refined fits connect the detail track and refined events to all four. See [model definitions and gates](decisions/0014-flight-experiments.md).
6. Use **Inspect flight** to navigate observations or events, check the crop, gaps, alternate positions, modeled points and residuals. Export the comparison for a summary. Use **File → Export diagnostics** for the full input to the benchmark. Export the workflow or workspace to reproduce settings separately from results. Keep exports private.

## Review and validation

```powershell
node scripts/benchmark-flight.mjs --inventory dataset > .tmp/inventory.json
node scripts/benchmark-shuttle.mjs --run .tmp/run.json --template > .tmp/labels.json
# After independent review of the original on the same timeline
node scripts/benchmark-shuttle.mjs --run .tmp/run.json --labels .tmp/labels.json > .tmp/score.json
node scripts/benchmark-flight.mjs --synthetic > .tmp/controls.json
node scripts/verify-flight-capture.mjs --video original.mp4 > .tmp/capture.json
# Populate only from trusted capture and calibration evidence
node scripts/verify-flight-capture.mjs --video original.mp4 --evidence .tmp/capture.json > .tmp/pairs.json
node scripts/benchmark-speed.mjs --pairs .tmp/pairs.json
node scripts/benchmark-flight.mjs --pairs .tmp/pairs.json
```

Keep a private inventory of view, session, lighting, court visibility, singles or doubles, occlusions, motion, retiming and known negatives. Split by original session before scoring. Give reviewers the original and a blank template without model results. Review the same timeline independently, including missed windows and dead time. Adjudicate disagreements and retain unresolved labels. Score only the agreed reviewed ranges. Never assign the source hash of an original to an excerpt. Synthetic controls, pilot labels and a second inference pass cannot establish held-out accuracy.

Set `session`, `view`, `split` (development or holdout), review kind (human, pilot or synthetic) and reviewer. Record the second reviewer and adjudicator separately. Frame visibility can be visible, absent, occluded or unknown. Use oriented source pixels for point, cork and other-court labels. Specify dead intervals and reviewed ranges in microseconds. Add optional side, shot class, flight end, crossing and landing on the contact record. The scorer uses an 8 px position tolerance and monotone contact matching within 67 ms, separately inside each reviewed range. Only ordinary samples enter the blind template. Review timing against the original before scoring native windows.

For the private capture tool use an original side-on recording with at least one continuous second of 120 or 240 Hz sensor evidence. Supply sequence, exposure, signed readout, hardware timestamps and their verified frame correspondence, clock tolerance at most 100 µs, a measured vertical target with independent geometry checks and a known straight lane with bounded depth. Each verified region must isolate the high-contrast white cork (5–40 pixels) across the measurement window. Supply the adjacent exposure bracket and independent same-shot reference with uncertainty, or a negative control reason. Reprobe the original for each attempt. Combine attempts only within a compatible setup. Author-supplied JSON cannot attest itself. This is a private validation tool. Ordinary recordings have no verified route to physical speed yet.

## Local leaderboard

Use synthetic profiles and scores only. The optional service is local to this machine. It stays off in SmartFlow, on static hosts and in the offline app.

```powershell
$env:SMARTSMASH_LOCAL_BOARD = '1'
npm.cmd run dev -- --host 127.0.0.1
# In another terminal, with the service running
node scripts/rd/moderate-board.mjs queue
node scripts/rd/moderate-board.mjs approve ID .tmp/private-review.json
node scripts/rd/moderate-board.mjs reject ID "Insufficient independent evidence"
```

Select **Load leaderboard** explicitly. Global covers this database only. Filter by two uppercase country letters. A submission requires a selected eligible shot, alias, country and separate preview confirmation. The service receives the three displayed fields and keeps scores pending. Keep the exported withdrawal receipt private. Use it to check the decision or remove the score. Anyone holding it can withdraw that submission. Public rows omit the receipt, source, evidence, account key and review notes.

The trusted operator controls the local CLI and private SQLite database in `.tmp/local-board`. Independently verify the same shot, profile, category, metric, bounds and unique evidence identifier before approving. For an isolated synthetic test use this private review record with the exact submitted value.

```json
{"profile":"test-01","kmh":200,"lower":198,"upper":202,"metric":"plane-cork-15-45ms-v1","category":"side-on","evidence":"synthetic-01"}
```

Reported entries immediately leave the rankings and return to the queue. Reject to revoke or reapprove matching evidence after review. One best per profile is shown, grouping close or overlapping results. To roll back, stop Vite, run `Remove-Item Env:SMARTSMASH_LOCAL_BOARD` and restart. Preserve the private database separately if retention is authorized. Do not expose the development server. Before public operation require explicit authorization, paired metric qualification, a hosted identity and moderator access system, independent server validation, authenticated deletion, abuse controls, TLS, backups and restoration trials, retention and privacy review, audit logs without private payloads, and monitoring. No public deployment is configured.
