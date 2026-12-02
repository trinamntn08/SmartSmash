# Select algorithms in SmartFlow

## Outcome

Players and developers can identify the algorithm behind each step, switch compatible algorithms on a connected step, and run locally installed YOLO models on the same recording.

## Scope and implementation

- Keep saved graphs and both existing presets compatible. Expose YOLO11n Pose on player detection and YOLO11s shuttle on shuttle detection with the same outputs as their existing alternatives.
- Offer the three experimental YOLO contact algorithms on a dedicated step. Each candidate identifies a possible hit by source frame and presentation time.
- Use the normal SmartFlow launcher, exact sampled frames and trusted local model files. A missing model must give an actionable error. Model selection must survive saving and reopening a graph.
- Update the catalog, inspector, canvas and results so the selected implementation is visible. Verify swapping, rewiring, cancellation and cache reuse through the normal editor.

## Verification

- In the built SmartFlow workspace, imported a 3.2-second local match excerpt, selected Full badminton, switched both detectors and connected the pose + shuttle contact step. With a 64,000 µs shuttle sample period, the YOLO player detector returned 31 boxes on 20 sampled frames. The shuttle detector completed on 50 samples with zero candidates, and fusion returned zero possible contacts.
- Switched the same two nodes to EfficientDet near-side crop and bright motion. They returned 99 person boxes and 552 shuttle candidates on the same samples. The run reused the recording, frame plan, court, alignment and contact experiment. The exported recording identifiers matched, and the diagnostics included both YOLO checkpoint filenames and SHA-256 digests. These observations verify pipeline execution. Accuracy requires independent labels.
- Replayed the existing stroke benchmark on a 135-frame recording with saved observations. Pose, shuttle, and fusion reproduced the saved scores. The missing-Python case returned the configuration variable and restart instruction.
- Cancelled a live YOLO request in SmartFlow, then completed a new run on the same recording. All 40 Chrome tests passed on the integrated branch, including graph restore, source-frame navigation and parallel detector branches.
- Type checking, all 221 unit tests, the production build and the SmartFlow build passed. The full unit run used a single Vitest thread after concurrent inference and test runs hit existing court-fitting time limits.
