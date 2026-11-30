# Local R&D viewer

## Outcome

Open a chosen file in a native Windows viewer, see the fitted court and person boxes over the video, and run a changed court algorithm again against the same source.

## Scope and implementation

- The npm command launches the viewer with an optional file path. The file picker works at launch and when switching recordings. The controls support playback, seeking, frame inspection and independent overlay visibility.
- The court adapter decodes the same sampling pattern as the app and runs the shared TypeScript fitter in Node. It caches the sampled pixels locally and scales the fitted lines to source pixels. The displayed court is a fixed fit for the recording.
- The native person adapter runs the verified EfficientDet model over the displayed frame. It returns person boxes and confidence for inspection. The overlay labels refer to detections for that frame.
- The first launch prepares an isolated Python environment and verifies the model. The development command works independently of the web and Android builds. [Runtime decision](../decisions/0011-use-a-native-rd-viewer.md)

## Verification

Run the npm command with a local clip and with the file picker. Inspect playback, seeking, boxes, the court fit, overlay visibility, rerun, file switching and invalid input. Check one no-court clip and one real clip. Run type checking and the scoped unit suite for the shared code.

- Type checking and all 143 scoped unit tests passed.
- The native smoke check exercised the file-picker callback with a selected file and with cancellation. It also checked invalid-file recovery, seek, frame step, play and pause, resize, both overlay toggles and analysis rerun on a real recording. On the recorded frame at 5.467 s, the model supplied six candidate person boxes and the court fitter displayed its estimate.
- The court adapter returned insufficient evidence for the generated recording without a court and gave a readable error for a missing file. A cached real-clip run took about 1.3 seconds including process startup and fitting.
- On the dark-line sample the native fit missed the two approximately marked near corners by about 205 source pixels on average. The person overlay also displayed false positives. These are visible cases for later algorithm work.
