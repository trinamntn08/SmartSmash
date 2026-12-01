# Local R&D viewer

## Outcome

Open a chosen file in a native Windows viewer, inspect the fitted court, net, and person boxes, and see replay measurements at the displayed frame. Rerun analysis against the same source after changing an algorithm.

## Scope and implementation

- The npm command launches the viewer with an optional file path. The file picker works at launch and when switching recordings. The controls support playback, seeking, frame inspection and independent overlay visibility.
- The court adapter follows the app's sampling pattern and runs the shared TypeScript fitter in Node. It seeks directly to sample frames in long AVC MP4s, caches the sampled pixels locally, and scales the fitted lines to source pixels. When the fit includes alignment probes, the viewer verifies both directions of floor markings on the displayed frame and translates the outline to follow small framing shifts.
- Native samples can make a weak bright-line fit pass before the fitter checks dark lines. The adapter asks the fitter to check dark markings when a bright result falls below the dark-pass score threshold. A dark result must pass the existing marking strength, stability, and alignment checks to replace it.
- The native person adapter runs the verified EfficientDet model over the displayed frame. It returns person boxes and confidence for inspection. The overlay labels refer to detections for that frame.
- The first launch prepares an isolated Python environment and verifies the model. The development command works independently of the web and Android builds. [Runtime decision](../decisions/0011-use-a-native-rd-viewer.md)

### Native replay metrics and net

- The court adapter returns the evidence-backed net when available. It can project a dashed estimate from the fitted floor and standard post height. Both use the court's frame alignment and visibility control. Only the evidence-backed net position can adjust the near-side cutoff used by player tracking.
- After court detection, a loopback Chrome session runs the existing recording indexer, active-play analysis, contact evidence, and player tracker. The bridge checks the native frame count and image geometry before displaying results. It publishes progress from both analysis workers. The viewer looks up metrics at the current presentation frame and cancels the bridge when switching recordings, rerunning, or closing.
- The native elapsed clock tracks supported active play. A `~` shot count is development evidence. Distances accumulate over tracked portions for near-side players and include time coverage. Speed follows the shared timing and flight reference rules. Unsupported recordings can still use native playback and the overlays where supported.

## Verification

Run the npm command with a local clip and with the file picker. Inspect playback, seeking, boxes, the court fit, overlay visibility, rerun, file switching and invalid input. Check one no-court clip and one real clip. Run type checking and the scoped unit suite for the shared code.

- Type checking and all 143 scoped unit tests passed.
- The native smoke check exercised the file-picker callback with a selected file and with cancellation. It also checked invalid-file recovery, seek, frame step, play and pause, resize, both overlay toggles and analysis rerun on a real recording. On the recorded frame at 5.467 s, the model supplied six candidate person boxes and the court fitter displayed its estimate.
- The court adapter returned insufficient evidence for the generated recording without a court and gave a readable error for a missing file. A cached real-clip run took about 1.3 seconds including process startup and fitting.
- The original native fit missed the two approximately marked near corners of the dark-line sample by about 205 source pixels on average. The updated adapter returned the same four source corners as production Chrome on `aTuan.mp4`, and Chrome displayed the overlay at frame 164. The adapter preserved the previous corners on two other recordings and returned insufficient evidence on the synthetic clip without court markings. The mixed-marking unit regression checks that a partial bright layout does not hide a complete dark court in the native path.
- The native launcher displayed the overlay on the painted doubles lines in `aTuan.mp4`. **Rerun analysis** restored the aligned overlay using cached pixels. `npm run typecheck`, `npm run test:unit` (144 tests), and `npm run build` passed.
- The file picker opened four local AVC recordings in the same Windows viewer, including `aTuan.mp4` and the 16-minute mixed-doubles match. Cold analysis took 3.6–5.6 seconds per recording. All 13 directly sought samples matched the sequential samples byte for byte in each recording. Visual checks at the start, middle, and 80% of each recording showed the outline on the visible court markings. The match's first frame used an offset of about 27 pixels right and 12 up. The generated clip without court markings still returned insufficient evidence.
- The native replay smoke test opened `aTuan.mp4` and stepped and sought between frames 164 and 1,001. At frame 1,001 it displayed `~00:31.7` active play, `~8` experimental shots, and near-side distances of `24.4 m` and `24.3 m` with 44% and 46% coverage. Smash speed was unavailable for this recording. The amber net followed the outline when seeking and resizing. Hiding the court also hid the net. The mixed-doubles excerpt returned a detected net, the dark-line clip returned a dashed estimate, and the no-court control returned neither.
- Rerun and close cancelled in-flight replay analysis. Stub tests exercised file replacement, partial failure, and unaligned frames. The bridge rejected a mismatched native frame index. Type checking, all 154 unit tests, the production build, and the Python and Node syntax checks passed. Native screen-reader verification remains open.
