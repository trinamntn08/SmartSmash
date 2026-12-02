# SmartSmash first measurement milestone

This plan records the manual development and validation prototype. The current product requirement is automatic analysis from a single recording. [Product goals](../../GOALS.md) · [Automatic analysis plan](automatic-court-analysis.md)

## Outcome

A player films several straight practice smashes in one short recording with a standard Google Pixel 6 on a tripod. On a desktop, they open the untouched file, calibrate the flight plane, find each impact, and mark the cork on individual frames. SmartSmash shows the fastest comparable measurement in km/h and replays that shot. The [product brief](../../GOALS.md) and [measurement decision](../decisions/0001-first-smash-metric.md) apply to every capture adapter.

## Scope and acceptance criteria

- Review one recording and one verified camera setup at a time. Import locally, reuse one accepted calibration, annotate multiple candidates, and see a result that updates when marks, impact, or calibration change. A mismatched or invalid calibration blocks scores until corrected.
- Lead with **Fastest measured smash**, then **Average speed 15–45 ms after impact**, the rounded speed in km/h, the replay, and **N of M reviewed shots measurable**. Count each unique candidate explicitly evaluated or skipped as unusable once. Show unfinished candidates separately and finalize after every candidate is reviewed. Use unrounded speeds for decisions.
- With one measurable shot, show its speed and replay with **Only one shot measurable**. If a seemingly fast shot fails a check, exclude it, give its reason in the review list, and use the best eligible shot if one can be distinguished. With no measurements, show **No measurable smash**, the count, and the most actionable failure. With close leaders, show **Too close to distinguish** and label any replay as an example. Show the contenders' estimates in review details and leave the winner unset.
- Show **Estimated in the calibrated flight plane** alongside any result based on the single-camera straight-shot assumption. Keep footage and annotations local. Accounts, a history dashboard, cloud analysis, native releases, automatic detection, and personal bests are outside this milestone.
- Complete the exact calculation and adverse-input checks, then demonstrate the whole workflow using one supported original Pixel 6 file. Treat the pilot targets and paired reference gates below as provisional. Report which gates have evidence and which remain open.

## Steps and dependencies

### 1. Qualify the Pixel 6 camera-to-file route

**Depends on** the owner's standard Pixel 6, a tripod, and a measured target. Start with a short stock-camera 1/8× timing trial and a direct USB copy before running the full court session. Google's standard Pixel 6 specification lists slow motion up to 240 fps, regular rear 1080p and 4K video up to 60 fps, and AVC (H.264) and HEVC. The Pixel Camera guide describes slow-motion mode and the 1/8× setting. Determine slow-motion resolution, lens/crop behavior, available modes, file codec, and saved timing by inspecting the actual phone and its files. [Pixel 6 hardware specifications](https://support.google.com/pixelphone/answer/7158570?hl=en#zippy=%2Cpixel-6) · [Pixel Camera recording guide](https://support.google.com/pixelcamera/answer/7064897?hl=en-GB#record-slow-motion)

**Court protocol**

1. Place the tripod at the side of the court with the optical axis approximately perpendicular to the intended vertical flight plane. Start with the rear main camera at 1× and landscape framing. Include the racket–shuttle contact area and the first few metres of flight with margin beyond the 45 ms endpoint. Pick one straight practice lane, use one shooter and the same shuttle type, and favor even light and a background against which the cork is visible. Keep the camera and framing fixed.
2. Place a rigid target or four taped markers on stands in the vertical plane through the intended strike and flight line. Measure their horizontal and vertical positions in metres. Aim for a rectangle around 4 m wide by 2 m high if space and framing permit, with the endpoints of a separate measured length inside the rectangle. Record the target in the same mode and preferably at the start of each continuous take. Remove it before hitting and leave fixed court landmarks visible. Recalibrate after moving the phone or changing lens, zoom, orientation, crop, stabilization, resolution, or any other setting that changes framing. Permit a separate calibration take only if its setup and landmarks can be checked against the shot clip.
3. Film ten straight smashes at 1/8× with mixed effort, including at least one continuous take with several smashes. Film five at 1/4× if available, and a regular 60 fps control if practical. Log anonymous shot IDs and approximate playback positions, phone/build and Camera app version, displayed mode, condition and lighting, rear lens/zoom, camera position and height, target measurements, fixed landmarks, framing, stabilization setting if available, and transfer method. Log every planned attempt including misses, drops, and visible out-of-plane shots.
4. Preserve untouched camera files, preferably copied from the phone over USB. Hash each desktop original and record its provenance. Keep originals and working files outside Git. Put an intentionally retimed or frame-dropped derivative in the challenge set without its timing sidecar. A bad transfer path is also useful as a challenge. Calibrate and test each route independently.

**Timing trial**

- Film an independent interval source in the same mode, lens and file transfer path. A practical target is a small crystal-clocked LED counter held in frame for at least two seconds. Use a documented or measured clock tolerance, for example a 1 ms Gray-code counter with enough bits to unwrap consecutive readings. Keep its LEDs in one image row, validate the tick rate against a known timebase, and note transition/rolling-shutter ambiguity. Use repeated trials at the start and end of a take or repeat the exact settings indoors if the first trial is unreadable. Record external clock readings bracketing any slow region or edit boundary under investigation. A normal display's refresh rate may be too low to resolve individual high-speed exposures.
- On independently decoded frames, read the clock and plot consecutive counts and elapsed clock time against sample number, raw track PTS and the movie's edited PTS. Inspect the full short trial and each candidate window. Verify multiple distinct captured exposures and their association with the encoded samples. Look for repeated images, time jumps, skipped clock intervals, varying slopes or repeated segments. A 1 ms counter gives adjacent readings around 4–5 ms apart for 240 fps or 8–9 ms for 120 fps. Compare cumulative slope with the clock across at least one second. Start by requiring agreement within 2% after clock quantization and declared clock tolerance, with deviations larger than one tick plus the mapped interval uncertainty explained by known gaps or ambiguous readings. Log interval counts and gap locations. Only use output frames whose capture times can be established.
- Approve a narrow route profile from repeated trials only if files with the same phone/build, camera mode and transfer method have an identifiable timing structure, a verified mapping, and sufficient distinct images. Store the test evidence, factor or mapping rule, validity range, its tolerance, and cadence diagnostics. Check that each candidate file matches the profile and has identifiable timing across its whole review window. For the pilot, bind the verified profile or per-file map to the original clip hash in the inspection manifest. If the profile leaves timing ambiguous, record timing evidence on the file itself or reject that interval. An edited copy cannot inherit the original's confirmation. A menu label, nominal frame rate, sample timestamps or clean playback on their own are insufficient.
- For verified real-time PTS, map capture microseconds one-to-one with track PTS after subtracting its origin. For verified uniformly slowed originals, use `captureUs = c0 + (ptsUs - p0) / slowdown` within that segment. A verified 240-to-30 route would use 8 and a verified 120-to-30 route would use 4. For known slow sections or edits, store monotonic piecewise segments pairing playback ranges and raw sample ranges with capture-time origins and slopes. Only measure within a verified contiguous capture range. Reject a shot if impact or any required sample crosses an ambiguous or discontinuous mapping. An edit representation that changes player playback alone needs playback remapping while capture time can still use the verified raw samples. Unknown slowdown, blended/interpolated frames, a collapsed gap with unrecoverable times, or unverifiable provenance yields no measurement for the affected range. Never infer capture time from `frameIndex / nominalFps`.

**Inspect the original files locally**

Run these PowerShell commands using FFmpeg and FFprobe. Replace the file path with the USB copy and choose a separate output folder per clip. Repeat probes for each mode and each challenge copy. The frame extraction below is for short trials. For longer files, narrow the probe with `-read_intervals` and start decode at a previous keyframe. FFprobe may seek to a nearby point, so filter the rows to the precise timestamp range after reading them. [FFprobe manual](https://ffmpeg.org/ffprobe.html) · [FFmpeg manual](https://ffmpeg.org/ffmpeg.html)

```powershell
$ssClip = 'D:\SmartSmash-pilot\originals\p01-slow8.mp4'
$ssInspect = Join-Path (Get-Location) '.tmp/pixel-inspection/p01'
New-Item -ItemType Directory -Force -Path $ssInspect | Out-Null
Get-FileHash -Algorithm SHA256 -LiteralPath $ssClip
ffprobe -version
ffmpeg -version
ffprobe -v error -show_format -show_streams -of json "$ssClip" |
  Set-Content -Encoding UTF8 (Join-Path $ssInspect 'streams.json')
ffprobe -v error -select_streams v:0 -show_packets -of json "$ssClip" |
  Set-Content -Encoding UTF8 (Join-Path $ssInspect 'packets-edited.json')
ffprobe -v error -ignore_editlist 1 -select_streams v:0 -show_packets -of json "$ssClip" |
  Set-Content -Encoding UTF8 (Join-Path $ssInspect 'packets-raw.json')
ffprobe -v error -select_streams v:0 -show_frames -of json "$ssClip" |
  Set-Content -Encoding UTF8 (Join-Path $ssInspect 'frames.json')
ffprobe -v trace -show_format "$ssClip" 2>&1 |
  Select-String 'elst|stts|ctts|displaymatrix'
ffmpeg -v error -noautorotate -i "$ssClip" -map 0:v:0 -an -fps_mode passthrough -f framehash (Join-Path $ssInspect 'framehash.txt')
ffmpeg -v error -noautorotate -i "$ssClip" -map 0:v:0 -an -fps_mode passthrough -frames:v 240 (Join-Path $ssInspect 'frame-%04d.png')
```

Check track time base, codec/profile, pixel format, coded and displayed size, sample aspect ratio, display matrix, rotation, clean aperture/crop if present, packet PTS/DTS/duration/flags, and decoded frame PTS or best-effort value. Record min/median/max capture intervals and count missing or repeated samples per candidate. Match decoded images to frames in presentation order and note timestamp rounding in the hash output. Equal hashes flag identical pixels. Also inspect consecutive images around the clock and cork for near duplicates, interpolated imagery, blur, clipping, or occlusion. Duplicate metadata and a stationary region alone are inconclusive. For an edited challenge example, run the following with a new output filename and keep the untouched input. Use the altered clip without a verified capture map.

```powershell
ffmpeg -v error -i "$ssClip" -map 0:v:0 -an -vf 'setpts=2*PTS,fps=30' -c:v libx264 (Join-Path $ssInspect 'challenge-retimed.mp4')
```

**Completion evidence** is a pilot inventory with original hashes, sample reports, clock-to-file evidence, the supported ranges and frame-spacing/visibility counts per mode, and a route decision. A 60 fps control should fail the provisional 10 ms mark gap even if its timing is verified. Only the Pixel trial can establish actual resolution, framing change, frame preservation, clock mapping, and how well the cork can be marked.

### 2. Choose and prove an import adapter

**Depends on** the route evidence from Step 1. The measurement fixtures in Step 3 can start while device footage is being collected.

| Evidence | Implementation route |
| --- | --- |
| Stock files have verified timing and enough clear samples | Start with a local desktop reviewer in stable Google Chrome. Prefer original AVC in MP4 if available in a mode that passes the pilot. Verify the track's exact codec string, configuration bytes, and sample output with `VideoDecoder.isConfigSupported()` and a short decode in the actual browser/OS. |
| Verified and clear stock files fail browser decoding or container support | Retain the original and test a local FFmpeg sample decoder. For the pilot, import a bounded lossless image sequence for selected windows plus a manifest linking each image to the original hash, track, sample identity, PTS, and capture time. Require one-to-one sample/image parity and consistent geometry. A playback proxy may be used for navigation if explicitly mapped to the source. |
| Stock files show useful images but source capture timing is lost or unverifiable, or local decode also fails to deliver those images | Run the native Android capture experiment below. Compare a fresh capture against the same clock and geometry protocol. Keep the desktop reviewer as the first measurement UI if the native file passes its import contract. |
| Timing can be established but neither tested mode gives enough visible marks | Adjust lighting, background, lens/framing or the court setup and repeat the pilot before selecting a capture route. |

WebCodecs decodes configured chunks and works in a worker on a secure context. It needs a separate MP4 demuxer and support depends on the browser and system decoder. Start on localhost with MP4Box.js sample extraction and a small adapter for track timing, edits and geometry. Use the AVC track configuration from the file. Prove the actual browser output rather than inferring support from successful playback. Record the Chrome and OS versions with the pilot. Treat HEVC as a capability test for the actual original if the camera gives HEVC. [W3C WebCodecs](https://www.w3.org/TR/webcodecs/) · [AVC registration](https://w3c.github.io/webcodecs/avc_codec_registration.html) · [Chrome developer guide](https://developer.chrome.com/docs/web-platform/best-practices/webcodecs) · [MP4Box.js](https://github.com/gpac/mp4box.js)

**Native Android experiment, conditional**

- Use a minimal Kotlin recording app with a single rear camera and SDR. Query CameraX `Recorder.getHighSpeedVideoCapabilities(cameraInfo)`, SDR qualities and `CameraInfo.getSupportedFrameRateRanges(sessionConfig)` for the actual preview/recording configuration. Try supported fixed 120 and 240 fps settings with `HighSpeedVideoSessionConfig` and `setSlowMotionEnabled(false)` to save high-frame-rate files. Log selected camera ID, lens, resolution, actual crop, stabilization and encoder profile. Measure file cadence with the same independent clock. Ignore preview cadence when deciding what the encoder saved. [CameraX high-speed video](https://developer.android.com/media/camera/camerax/video-capture#high-speed-and-slow-motion-video)
- If CameraX cannot provide a viable configuration or enough timing evidence, query Camera2's constrained high-speed capability and `StreamConfigurationMap.getHighSpeedVideoSizes()` / `getHighSpeedVideoFpsRangesFor(size)` on the rear IDs. Configure the supported constrained session and submit the generated high-speed request list to a compatible recording surface. Collect sensor timestamps, frame numbers, exposure time, rolling-shutter skew, crop and timestamp source when exposed. Record callback gaps and batching. Compare available capture results with encoded PTS, clock counts and decoded images. Logs must demonstrate sample correspondence before a capture-time sidecar can certify it. Persist original sample linkage, clock origin and uncertainty in the same import contract. [Camera2 stream configurations](https://developer.android.com/reference/android/hardware/camera2/params/StreamConfigurationMap) · [Constrained high-speed sessions](https://developer.android.com/reference/android/hardware/camera2/CameraConstrainedHighSpeedCaptureSession) · [CaptureResult timing](https://developer.android.com/reference/android/hardware/camera2/CaptureResult#SENSOR_TIMESTAMP)
- After capability checks, collect ten matched attempts per viable mode in alternating blocks with the same lighting, lane, shooter and shuttle type. Prefer 120 fps if it passes timing and produces more measurable attempts than 240 fps and achieves at least 8/10. If both qualify with equal coverage, prefer the mode with more distinct usable marks and narrower measured uncertainty, then 240 fps if still tied. If neither qualifies, document which requirement failed before changing the setup or thresholds.
- **Completion evidence** is a reproducible record of the configurations, timing and visibility comparisons, and a verified original or native recording that can be decoded with the chosen adapter. A clear native clip with unresolved sample correspondence keeps that route pending.

### 3. Implement the measurement contract and fixtures

**Depends on** the agreed metric. Synthetic inputs exercise the core before choosing the production decoder. The app uses Node.js 24 LTS, pure TypeScript and Vitest for the core and adapter tests, Vite and React for the local desktop interface, and Playwright with branded Chrome for the browser journey. Keep DOM, codecs and disk or browser state at the edges so adapters can be replaced without changing the metric. See the [development commands](../../DEVELOPMENT.md#development).

```mermaid
flowchart LR
    A[Local original and optional timing manifest] --> B[Import and provenance]
    B --> C[Sample index and decoder]
    C --> D[Capture-time mapping]
    C --> E[Oriented frames]
    E --> F[Plane calibration]
    E --> G[Impact and cork annotation]
    D --> G
    D --> H[Measurement and quality checks]
    F --> H
    G --> H
    H --> I[Ranking]
    I --> J[Result and replay]
    C --> J
```

| Proposed path | Responsibility |
| --- | --- |
| `src/media/` | Document/file identity, MP4 index, decode worker, fallback manifest, timeline and orientation transforms |
| `src/measurement/` | Versioned types, capture-time validation, calibration, track interpolation, sensitivity and ranking |
| `src/review/` | Local session state, frame marking, calibration setup, quality feedback and replay |
| `tests/unit/` and `tests/fixtures/` | Exact JSON vectors, timing/adverse cases and tiny generated synthetic videos with manifests |
| `tests/e2e/` | Local file-to-result browser tests and the unsupported-file journey |
| `scripts/` | Developer-only fixture generation if needed and a reference evaluator that reads external inputs |
| `experiments/android-capture/` | Conditional device capability and recording experiment |
| `.tmp/pixel-inspection/` and `.tmp/reference/` | Ignored local work areas for inspection and reports. Keep personal originals in a private folder outside the repository. |

**Frame identity and time**

- Key a frame by original file SHA-256, video track ID, and track sample ordinal in decode order. Retain integer track ticks and time-base numerator/denominator for PTS and DTS. Feed samples in decode order starting from a preceding sync sample. Associate outputs back to the source ordinal via a unique chunk timestamp when PTS are unique, or a decoder adapter with explicit sample linkage. Display frames in verified presentation order. If equal or rounded timestamps make linkage ambiguous, flag the affected frames and block a score if needed. Keep raw and movie presentation times distinct, with both available for audit.
- Normalize capture to integer microseconds relative to the first verified captured sample in the clip or supplied capture epoch, with an explicit origin and conversion rule. Use rational arithmetic until conversion to microseconds. A mapping may contain uncovered ranges. Preserve spacing between distinct exposures, including verified lost exposures. Classify a repeated image as one exposure when confirmed and retain the gap to the next distinct image. Exclude uncertain or corrupt images. Timestamps must increase strictly among usable frames.
- Make annotation coordinates pixels in the oriented source image, with origin at the top left, x right and y down. Account explicitly for the clean aperture, sample aspect ratio, display rotation/mirror and UI scaling, storing the transform and inverse. Apply the same transform in calibration and shot marking. If active framing changes over time and cannot be reconciled with the calibration, reject the affected shots.
- Keep an index of metadata and read file slices in a worker. Use `<video>` and `requestVideoFrameCallback()` only for scrubbing/preview where helpful. The latter reflects presented frames. Step and mark from decoded samples. Decode from the preceding sync sample to the requested interval, cancel stale requests, and begin with at most eight retained full-resolution frames plus a bounded decoder queue of eight submitted chunks before yielding. Release evicted and unused `VideoFrame` objects and revoke object URLs when the session ends. Store marks and metadata as the user moves through the clip. Verify these provisional memory budgets on the pilot desktop. [HTML video frame callbacks](https://html.spec.whatwg.org/multipage/media.html#video-frame-request-callbacks) · [WebCodecs processing and frame lifetime](https://www.w3.org/TR/webcodecs/)

**Impact and track**

- Define contact onset using the last frame definitely before racket–shuttle contact and the first subsequent frame showing definite contact or definite immediate outgoing flight associated with that strike. Use the capture-time midpoint for the nominal impact and the full bracket for sensitivity. During review, step through consecutive distinct frames, with any ambiguous ones inside the bracket. Log both frame IDs and the evidence for the upper bound. Reject a missing or non-unique strike, obscured change of motion with no defensible adjacent evidence, or a bracket wider than 10 ms provisionally. Audio or the playback head can help locate the strike.
- Mark the centre of the visible cork cap consistently, excluding the skirt and motion streak. Zoom or magnify to place it. Use one mark per distinct exposure, at least four usable marks, and marks bracketing both measurement endpoints in the nominal and every accepted sensitivity case. The maximum gap between neighboring marks used for the window, including bracket segments at the edges, starts at 10 ms in capture time. Use exact endpoint marks when present. No extrapolation. A verified missing frame is tolerable only if remaining distinct marks still meet coverage and spacing. Reject occluded, heavily blurred, inconsistent or obviously misidentified corks. Flag abrupt zigzags or apparent reversals for re-marking; if they cannot be resolved, reject the track. Record reasons when a reviewer excludes a mark.
- Display the required span and keep extra frames on either side for re-marking. At nominal 120 fps, eligible consecutive frames are about 8.33 ms apart and a missing mark can exceed the gap budget. At nominal 240 fps, one missing frame may still leave an acceptable gap. Use exact fixtures, downsampled higher-rate reference tracks and independent reviewers to evaluate window coverage, sensitivity and bias before changing count, gap or bracket rules. Re-run previous adverse cases and version the configuration for any change.

**Calibrate the vertical plane**

- Pair the four measured target corner coordinates in metres with their oriented pixel coordinates, in consistent winding order. Fit a normalized planar homography with the measured horizontal/vertical axes. Reject duplicate points, collinearity, crossing/non-convex order, invalid lengths, a near-singular transform, or a projective denominator that changes sign in the usable region. Use the target quadrilateral as the initial valid marking region. Mark both ends of the independent measured length not used in the fit. Start with a relative error limit of 2% after checking the measurement uncertainty for that validation length. If the check fails, re-mark, remeasure or recapture. Four fit points alone provide no independent scale check.
- Recheck two or more static landmark positions spread across the frame near the active section at the target, near each shot, and at the end of the recording. Start by flagging shifts over 2 oriented source pixels or an unexplained geometry or lens change for recalibration. This is a screen for change and needs visual review for local warping. An image with unexplained local stabilization, distortion or framing changes is unusable. Prefer central framing and repeat the independent scale check across the measurement region in the pilot. A single homography does not correct lens distortion. If residual distortion is material, narrow the accepted region or verify lens undistortion before fitting.
- Treat rolling shutter as row-dependent exposure time. Use documented/measured readout and exposure bounds when available to vary capture time and the contact bracket. Use observed blur and repeated clocks for screening on stock files. An indistinguishable cork, untrustworthy contact bracket or unresolved row timing that prevents defensible endpoint coverage is a quality failure. Use plausible pixel uncertainty for any remaining localized blur. Record unquantified effects as limitations.
- Use floor markings to guide the launch and landing corridor and observe obvious cross-court motion, curved/sliced shots and unplanned camera changes during the pilot. Reject a shot known or suspected to leave the plane materially. A straight projected track can still have depth motion. Where a calibration setup or reference supplies independent depth bounds, model alternate rays/planes over that range and include the resulting distance variation. Otherwise scope the speed and ranking to the calibrated plane under the straight-shot assumption, record depth as unbounded, and leave true 3D speed and rank unverified. Use the same lane/setup for comparable shots.

**Calculate and rank**

1. Map marks to plane metres first. Let `t0` be the midpoint capture time and use endpoints `t0 + 15000 µs` and `t0 + 45000 µs`. Find adjacent marks around each endpoint and linearly interpolate the two metric positions in capture time. Keep interior metric marks, sum consecutive Euclidean distances including both endpoints, divide by `0.030 s`, and multiply by `3.6` for km/h. Store the endpoint chord as a diagnostic for excessive polyline length from marking jitter.
2. Compute a deterministic sensitivity range. Start with the full impact bracket, the verified timing map's tolerance, measured target dimension tolerances and bounded calibration-mark and cork-mark errors. Use the reviewer-selected plausible pixel radius for each mark based on zoom and visibility, with a provisional 1 px minimum. For a mark or a fitted corner, use nominal and the four pixel-box corners. Sweep the impact endpoints and impact times where either endpoint crosses a sample, along with the midpoint. Exercise the nominal and extreme timing maps supported by the profile, preserving ordering. Use low/high scale scenarios and refits with corner perturbations, including coherent ±x/±y shifts and opposing edge shifts. For each valid scenario, map mark uncertainty to a radius in metres, interpolate the radii with the endpoint weights, and bound each segment by its length ± the sum of endpoint radii, clipped at zero for the lower bound. Take the outer bounds across scenarios and include any independently bounded depth or readout variants. Treat uncovered endpoints, a failed calibration scenario, or a scenario with invalid chronology as an unresolved measurement until the reviewer corrects the input. Store the sensitivity inputs and model version. This range describes the modeled perturbations and has no statistical confidence level.
3. Only rank eligible shots in the same clip under the same metric, calibration and geometry assumptions. Sort by descending full-precision nominal km/h, then impact capture time ascending and candidate ID ascending. The latter keys only fix display order. A leader is distinguishable when its lower speed bound exceeds every contender's upper bound and each nominal difference exceeds 3% of the leader's nominal speed. Otherwise keep the leader and every candidate that fails this pairwise separation in the unresolved group. Equality counts as close. Recheck quality before rank publication and replay only the chosen candidate or clearly labeled example. Format the displayed speed as a whole km/h.

**Minimum records**

| Record | Fields |
| --- | --- |
| Clip and frame | Schema version, source hash and byte length, private filename as a session label, recording route and device/build/mode/transfer provenance, codec configuration and track, coded/oriented dimensions, transform and framing fingerprint. Each frame carries its ID, raw PTS/DTS and duration in ticks, time base, presentation/capture µs, sample flags and duplicate/gap status. Store mapping segments, origins, evidence IDs, verification status, and tolerance. |
| Calibration | ID/version, shot and calibration source IDs or setup match, target frame, four pixel/metric pairs, independent length in m and residual, field of validity, homography, corner and length precision, landmarks and geometry status. |
| Candidate shot | ID, clip/calibration IDs, approximate navigation location, two impact frame IDs and evidence, midpoint/bracket in capture µs, cork marks by frame and oriented pixel coordinates with uncertainty and inclusion state, and review state. |
| Measurement | Metric and algorithm versions, shot/calibration IDs, input revision, impact and endpoint capture µs, supporting frame IDs, endpoint positions/distance in m, value and bounds in km/h, applied assumptions and issues. Update source linkage and recompute when evidence changes. |
| Quality issue | Stable code, stage, severity (warning or blocking), evidence frame/segment if applicable, and corrective message. Cover timing, decoder, image quality, impact ambiguity, camera movement, geometry and tracking. |
| Ranked result | Input revision and rule version, reviewed/measurable counts, sorted IDs, state (winner, single, close, or none), nullable winner ID, unresolved IDs, issues and replay bounds linked to original frame IDs. |

Publish portable versioned JSON descriptions, synthetic input vectors, and expected outputs/tolerances for later Android and iOS adapters. Keep homography, timing normalization and rules expressible independent of React and WebCodecs. Port against the same fixtures before considering a shared mobile framework.

**Completion evidence** is a pure calculator that passes the exact and adverse-case suite, and an import adapter that produces stable frame IDs and equivalent source/timing geometry for one qualified clip. The latter depends on Step 2.

### 4. Build the manual local web journey

**Depends on** the calculator and a supported sample adapter. Use a single local workflow with small controls on the frame view and a result view focused on the highest measurement.

1. Offer a file picker for the original, then show the clip's route assessment. Offer a useful message for unknown timing and a different message for unsupported decode. Load a matching optional timing/decoder manifest through a local picker. For a valid clip, let the player scrub to its target, mark four vertices and the check length, enter metre values and confirm the setup. Reuse it for all candidates in the clip.
2. Allow the player to pick an approximate strike, navigate decoded frames one at a time, mark both impact bounds, and click the cork centre. Show coverage, quality issues and actions to repair or skip. Identify duplicate candidate selections for the same strike. Candidate corrections, skipped shots, and recalibration all invalidate the corresponding measurements before recalculating. Present a single selected replay at final review, using sample-indexed frames over roughly 20 ms before impact through 80 ms after it and slowing them for viewing. Clamp to available range and preserve verified capture spacing inside the measurement window.
3. Load the local files in memory and avoid uploads, accounts, analytics, remote fonts or asset calls during review. Hold annotations and decoded data in session memory. Refresh/close or **Clear session** releases the session. For pilot evidence allow an explicit local JSON export with hashes, frame IDs and numeric marks. Include an optional private log or notes outside Git, leave video and personal filenames out of exports by default, and explain where any user-saved file remains. A verification run should see only localhost/network-free media handling and no persisted clip or mark data after reopen. Keep large public downloads and personal footage out of Git.

**Completion evidence** is a cold-start run from the documented README commands, import of a verified original through the normal file picker, confirmation of all result states using fixtures, and an owner run on the stock or native Pixel path. Provisional desktop performance target is stepping a cached frame in under 100 ms and opening a shot window in under two seconds after indexing on the pilot desktop. Record actual machine, clip and timing if missed.

### 5. Validate reference accuracy and the owner workflow

**Depends on** the manual reviewer and the exact fixture suite. Start checking availability of paired reference footage during the pilot.

**Select and compare recorded references**

1. Admit a clip for end-to-end accuracy only with documented capture timing for the exact supplied file, visible impact, recoverable metric calibration over the track, and independently supplied samples or a trace for the same shot through the full possible 15–45 ms window. Confirm shot identity, version, trim/retime history, units, tracked feature, and reference uncertainty. Record provenance, licensing, and each eligibility decision. Prefer cork-centre position or a time-based cork speed trace. Use a different tracked point only if the reference can be converted to cork speed with a defensible uncertainty. Otherwise keep it for numerical or qualitative checks.
2. Identify the same contact onset on both sources, aligning the before/contact-or-departure bracket on their verified capture clocks. Retain both brackets, any frame matching or offset, and alignment uncertainty. If the published trace uses a different event such as release, establish the offset to contact onset with visible evidence, or decline a paired comparison. Adjust the reference bounds for time alignment. For metric positions, interpolate the endpoints and sum metric path segments across the window. For an independently measured speed-versus-time trace, interpolate and integrate speed across the same window, then divide by 0.030 s. For distance-indexed data, require a documented time mapping before using it. Report sample cadence, position/scale errors, reference speed and its uncertainty. Check downsampling and the chord diagnostic when different cadences might amplify jitter.
3. Blind the reviewers to the reference values during marking. Report signed bias and absolute relative speed error `abs(appKmh - refKmh) / refKmh` by shot, the median and number of paired shots, and the eligible but rejected count with reasons. Quantify how reference uncertainty affects conclusions. Evaluate winner selection by group, using the expected highest comparable reference value and a separate close group. Use only comparable groups of multiple shots in one recording for the end-to-end claim. A group assembled from separate references can exercise the ranking function.

**Collet starting point**

- The preprint identifies Figure 3 as the centre-of-mass trajectory of a T. Jr. Popov smash. It associates public Video 1 with A. S. Rasmussen and Figure 4, and Video 2 with C.-L. Wang and Figure 5. Figure 4 includes cork and centre-of-mass speeds versus distance. Figure 5 supplies speed versus distance. These are leads for matching reference material if source timing, per-shot scale and a time-based trajectory can be established. The publication's overall camera settings are insufficient to assign a timing map to either public MP4. [Published study](https://doi.org/10.1088/1402-4896/ae5361) · [Author preprint, sections 2, 4.1 and 4.2](https://arxiv.org/pdf/2601.01412) · [Zenodo dataset](https://zenodo.org/records/18142286)
- Both Zenodo MP4s matched their listed MD5 hashes. FFprobe found that `Video1Smash.mp4` is AVC at 1340×546 with 722 decoded frames and `Video2Smash.mp4` is AVC at 1386×768 with 150 decoded frames. Both report 30/1 fps with a 1/30000 track time base and initial packet spacings of 33.33 ms in presentation time. Capture-time mapping and metric calibration for the downloadable files are still open. [Zenodo files](https://zenodo.org/records/18142286)
- Verified the `Figure3.txt` MD5 `93d0a4f1a5458ff6ed51c9221b8cae3d`. Parse the first three tab-separated fields using decimal commas. The header labels time as ms, but the numeric spacing of approximately 0.000338 matches the published sub-millisecond capture cadence only when the numeric values are seconds. Consecutive position differences on that scale also yield velocities of the order reported in the table. Use seconds explicitly and record the inferred header discrepancy. The series starts near `t = 0` and `x = 0` and the paper measures distance from racket impact. This supports an impact-relative origin. The exact contact-frame convention/offset remains undocumented for this export, so use the supplied zero as a provisional numerical anchor only. [Figure 3 source file](https://zenodo.org/records/18142286/files/Figure3.txt?download=1) · [Author preprint, Figure 3 and method](https://arxiv.org/pdf/2601.01412)
- Reproduced the benchmark using endpoints at numeric times 0.015 and 0.045, bracketed by 0.014880/0.015218 and 0.044978/0.045316 seconds. Linear interpolation gives metre endpoints (1.308408, 2.757331) and (3.207492, 2.332527). The sampled 2D path length between them is 1.954162 m or 234.499 km/h. The chord is 1.946016 m or 233.522 km/h. The ~234 km/h number is a centre-of-mass numerical benchmark using the inferred zero. It supplies no paired video or Pixel speed-error result. Keep the source file outside Git and use the stated endpoints and calculation for reproduction. [Zenodo dataset](https://zenodo.org/records/18142286)

**Public reference run**

- Downloaded and verified `Figure3.txt`, `Figure4.txt`, `Figure5.txt`, and both smash MP4s under CC BY 4.0. The two companion speed tables use distance as their independent variable. The clips show the strike and shuttle, and inspection found no visible capture time or independent flight-plane scale for this comparison. [Dataset and checksums](https://zenodo.org/records/18142286) · [Dataset license](https://datasetcatalog.nlm.nih.gov/dataset?q=0001941932)
- The production calculation core returned **234.499 km/h** on the Figure 3 numerical benchmark and **233.522 km/h** for its chord diagnostic. The median source interval was 338 µs using the inferred seconds. Across all downsampling phases, the maximum absolute change from the dense result was 1.083 km/h near 247 samples/s and 1.626 km/h near 123 samples/s. A sample near 60 samples/s failed the mark-gap check. This measures sensitivity to sampling on one published trace.
- FFprobe decoded 722 and 150 frames at 30 fps presentation. The browser file picker rejected both recordings with no manifest and rejected the same two recordings with the unrelated synthetic timing manifest. The run yielded zero paired speed comparisons and zero paired winner groups.
- TrackNetV2/3 provides image-coordinate annotations, which can support later tracking tests. The stereo speed study releases trajectories and annotations on request and withholds raw footage. The event-camera study offers its reference trial data on request. None of these releases supplied a downloadable same-shot cork-speed pair for this run. [TrackNet dataset](https://hackmd.io/@TUIK/rJkRW54cU) · [Stereo validation study](https://arxiv.org/abs/2611.00031) · [Event-camera validation study](https://arxiv.org/pdf/2605.28011)

**Run the owner workflow**

- Use 1/8× as the predeclared primary stock mode. Keep each original and the calibration sequence linked by hashes. Have the owner complete one uninterrupted file-to-result run. Time import, marking/replay responsiveness and review effort. For each of the ten primary attempts record whether timing passes, the number and spacing of clear cork samples, impact bracket, calibration residual, score or primary failure and relevant secondary issues. Compare the five 1/4× attempts and the 60 fps control separately. Keep the denominator at ten primary attempts even if some attempts fail. If an alternate mode becomes primary, test a fresh set of ten attempts.
- For repeatability, have two reviewers independently calibrate and re-mark the same clips without each other's markup or scores. Pair measurements by candidate ID. Record relative difference using the mean of their estimates as denominator, which attempts were measurable by both, and how often each selected the same winner or called it close. Investigate disagreements by repeating calibration-only, impact-only and cork-only changes. Use a larger set for the repeatability gate and preserve rejected/missing reviewer measurements in the report.
- Record an anonymous failure log with clip digest, shot ID, file route/profile, timing map, usable span, calibration ID, failure stage, observed evidence, and disposition. Distinguish unsupported timing, decoding, image quality, impact ambiguity, camera movement, geometry/depth, and tracking. Review any lost apparent winner to check exclusion and fallback behavior. Pixel coverage, usability and repeatability can be evaluated with owner clips. Absolute Pixel speed accuracy and true winner accuracy remain open without a suitable same-shot reference for those shots.

**Completion evidence** is an owner session report and separate calculation, recorded-reference and Pixel findings with counts and uncertainty. A reference procurement or matching gap leaves the accuracy gates pending. A reproducible bias on eligible paired clips calls for an investigation of scale, depth and contact timing before further automation.

## Verification

### Exact calculation and adapter fixtures

Use versioned fixtures with input geometry/time and independent expected results instead of deriving the oracle from the production code.

| Fixture | Expected behavior |
| --- | --- |
| Known straight motion | Plane rectangle (0,0), (4,0), (4,2), (0,2) m maps to oriented pixels (100,400), (500,400), (500,200), (100,200). With `t0` at 0 relative µs, a bracket of −4000/+4000 µs, and marks at 10000, 18000, 26000, 34000, 42000, 50000 µs, use `x = 0.5 + 60t` m, `y = 1` m with `t` in seconds. Use an ideal zero-perturbation calibration for nominal assertions. Endpoints are (1.4, 1) and (3.2, 1) m, path 1.8 m, 216 km/h. Assert ±1e−6 km/h for the pure calculator. Test a non-affine quadrilateral with independently generated projections. |
| Known path with a bend | Use 10, 20, 30, 40, 50 ms with metric positions (0.4,1), (0.8,1), (1.2,1), (1.2,1.4), (1.2,1.8) m and a fixed impact at 0. Check pure path arithmetic at interpolated 15 and 45 ms. The path is 1.2 m or 144 km/h, while the chord is about 0.849 m. |
| Geometry | Test equivalent output under rotation/crop and known pixel transforms. Swap corners, make the points collinear, move landmarks after calibration, and intentionally enter 4.4 m for the 4.0 m width while keeping the independent horizontal check correct. Reject invalid, mismatched or inconsistent calibrations. |
| Sample indexing and time | Test B-frame decode/presentation order, nonzero origins, variable spacing, verified uniform 4× and 8× stretching, and a supported map with edits or explicit playback offsets. Assert equivalent capture timestamps and scores for equivalent verified samples. A duplicate never adds a mark. A verified lost 240 fps exposure can leave an 8.33 ms gap. A lost 120 fps exposure leaves roughly 16.67 ms and blocks measurement if that gap intersects the window. Reject ambiguous duplicate PTS, unrecoverable gaps, unknown slowdown, and unverified edit transitions in the shot window. |
| Impact and track | Test absent, ambiguous and too-wide contact brackets, exact endpoints, fewer than four marks, inability to cover endpoints across the bracket, a gap over 10 ms, and a mark on a duplicate or explicitly occluded frame. A known out-of-plane shot is ineligible. |
| Ranking and sensitivity | In one synthetic recording, generate supported shots at 70, 60 and 50 m/s (252, 216, 180 km/h) and a faster-looking unusable shot. Assert the 252 km/h result, matching replay ID and 3/4 reviewed coverage. Vary mark, scale, mapping and contact inputs and confirm the estimate range responds. Test overlapping ranges, exact thresholds and equal nominals, a sole usable shot, and zero usable shots. Include a 216 vs 219.6 km/h pair that must remain unresolved even with small ranges. Shuffle candidate iteration order and assert stable output. |

For the browser fixture, encode a tiny generated video of a measured target and several visually trackable synthetic shots, with a known exact sample-to-capture map. Include a rejected derivative with plausible 30 fps metadata. Check normal file loading, frame annotations at varied UI zoom, calibration and candidate edits, replay of the selected frame IDs, fallback/error states, and reload/clear-session behavior. Compare decoded frame order and timing against independent FFprobe output and the fixture's expected sample map. Track memory and request cancellation when switching candidates.

### Provisional validation gates

| Check | Pass evidence |
| --- | --- |
| Pixel eligibility and coverage | At least 8/10 primary-mode attempts yield a measurable shot, including a complete multi-shot run through the original-file reviewer. Record exact counts and alternate-mode performance. |
| Independent review | Use at least 30 independently double-marked clips chosen in advance for the ordinary result journey. At least 90% must yield the same selected shot with two estimates within 5% of each other using their mean as denominator. Retain failed or missing pairs in the denominator. Report candidate-level agreement and clear/close decision agreement separately, including on dedicated close cases. |
| Speed accuracy | Median absolute relative speed error is at most 10% on at least 20 eligible paired measurements across multiple recordings. Report per-shot signed bias, paired counts, and coverage for the full eligible set. A reference with unresolved feature, timing or calibration cannot enter this gate. |
| Winner selection | Use at least 20 eligible multi-shot groups with a reference leader at least 10% faster than the runner-up relative to the leader and separated reference uncertainty ranges. At least 90% must produce that leader and replay. Count abstentions, wrong winners and missed eligible leaders as failures. Check at least 10 close groups, where the reference leaders are within 3% or their intervals overlap, and require zero confident winners that contradict the close label for this pilot challenge. Use generated close cases for exact coverage until eligible recorded groups are available. |
| Timing rejection | Zero confident results for known unusable timing in the first challenge set. Include unknown uniform slowdown, lost or synthetic frames with unknowable capture time, and ambiguous edited regions. Confirm that verified controls succeed where geometry and coverage qualify. |

These thresholds and sample sizes are initial engineering targets. Report numerator and denominator, and group repeat assessments by recording when describing coverage. A small pilot estimates feasibility and cannot establish performance across phones, courts or lighting. Version any threshold change, justify it with evidence and re-run the frozen challenge set.

### Commands and current evidence

Use the PowerShell probes in Step 1 during the first executable task. Run the following from the repository root after scaffolding. Define the scripts and document the prerequisites and actual commands in the README in that implementation. Set the private paths to the verified files on the test computer.

```powershell
git status --short --branch
npm ci
npm run typecheck
npm run test:unit
npm run test:e2e
npm run build
npm run dev -- --host 127.0.0.1
```

The browser suite starts its own server using installed Chrome. Use the printed localhost URL from `dev` for the manual owner rehearsal. Run the public checks with the commands below. They generate `.tmp/reference/collet-validation.json`.

```powershell
npm run fetch:reference
npm run validate:reference
```

Once eligible paired recordings are available, compare exported reviews against a manifest containing the verified source hashes, capture timing, calibrated trajectory or speed trace, contact alignment, feature type, uncertainty and group ID. Include rejection and coverage statistics.

| Verification | Current evidence |
| --- | --- |
| Public source checks | Official camera and decoder documentation consulted. The two public Collet MP4s and Figure 3 values were checked as described above. |
| Public reference validation | Five downloaded files verified. The production-core benchmark and downsampling checks passed, and Chrome blocked scoring both unqualified clips. See the public reference run above. |
| Inspection command smoke test | FFmpeg and FFprobe 8.1.1 produced the documented JSON, frame hashes, PNG frames, and retimed copy from a temporary synthetic AVC MP4. The Pixel-specific interpretation is pending. |
| Calculation and manifest fixtures | `npm ci`, `npm run typecheck`, and `npm run test:unit` passed with 61 tests. The track screen flags definite backtracking. Ambiguous visual evidence still needs manual review. |
| Desktop fixture flow | `npm run test:e2e` passed all five tests in installed Chrome. The fixture generator verifies 100 sample timestamps and frame order with FFprobe and distinct images with FFmpeg frame hashes. In Chrome, 2 of 3 reviewed shots were measurable, the 252 km/h leader replayed its source frames, and sole, close, and no-measurement outcomes were correct. Verified timing and decode failures, frame cancellation, zoomed marking, duplicate handling, calibration edits, export privacy, and session cleanup. `npm run build` passed. The built app also imported the fixture and drew its first source sample in Chrome through Vite preview. |
| Browser and Android preview | Seven Chrome tests now cover the existing reviewer plus the one-tap browser demo and the source-linked image route bundled in the APK. `npm run apk` built a debug package that passed APK signature verification. The 100 extracted images matched their manifest and the extracted app completed the 252 km/h demo in Chrome at a phone-sized viewport. Installation, launch, and system pickers on Android remain unverified. |
| Production adapter and native experiment | The browser reads the [source-linked synthetic AVC fixture](../decisions/0002-source-linked-media-evidence.md). The original-file route, pilot performance targets, and any native experiment depend on camera qualification. |
| Pixel file timing, quality and owner usability | Pending the original Pixel 6 pilot clips. |
| Paired reference speed error and winner selection | Pending suitable same-shot footage, geometry, timing and trace provenance. |

## Handoff

Continue on `feat/first-measurement`, based on `main` at `b8fcd4d`. The pure TypeScript core and synthetic fixtures cover the calculation portion of Step 3. For the first device task, film the short 1/8× Pixel 6 stock-camera clock trial, copy the untouched file over USB, and compare decoded samples with the clock in Step 1. Record device findings in [current status](../status.md). Follow the [commit and push workflow](../../AGENTS.md#git-and-delegation) after each completed change.

The desktop reviewer has been exercised against generated media. Qualify the production import route when the capture mapping and cork visibility have evidence. Use the local decoding branch if a verified original fails browser decoding. Use the Android experiment if viable stock footage has lost its timebase. If paired results show bias, resolve scale, depth and contact timing before reducing human review.

After the manual measurement and accuracy gates, suggest impact brackets and cork tracks for confirmation and measure correction effort and false successes. Release native Android capture on qualified devices using the same contract. Qualify iOS capture/import with the same fixtures and device evidence, and retain the web reviewer. Next, detect rally boundaries and candidate smashes automatically, ranking only measurable shots and keeping the close and unavailable states. Add history and personal bests once results remain comparable across sessions.
