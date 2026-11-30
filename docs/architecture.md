# SmartSmash architecture

[Algorithm contracts](algorithms.md) documents the inputs, units, results, and fixtures for each calculation.

## Dependencies

Arrows point from a caller to a dependency.

```mermaid
flowchart TD
    Browser[Browser] --> App[React app]
    Android[Android preview WebView] --> App
    App --> Workflows[Review workflows]
    Workflows --> Media[Recording and frame adapters]
    Workflows --> Shot[Shot evaluation]
    Workflows --> Ranking[Shot ranking]
    Workflows --> Rally[Rally analysis]
    Workflows --> Reference[Reference rally]
    Workflows --> CourtDetection[Court detection]
    Workflows --> PlayerTracking[Player tracking]
    Workflows --> ActivePlay[Active play and contacts]
    Media --> Timing[Capture timing]
    Media --> Projective[Projective geometry]
    Shot --> Timing
    Shot --> Flight[Flight-plane calibration and projection]
    Shot --> Speed[Smash speed]
    Shot --> Projective
    Speed --> Timing
    Flight --> Projective
    Rally --> Strokes[Rally duration and strokes]
    Rally --> Movement[Player movement]
    Strokes --> Timing
    CourtDetection --> Court[Court geometry and floor calibration]
    PlayerTracking --> Court
    PlayerTracking --> Movement
    ActivePlay --> Court
    Movement --> Court
    Court --> Projective
```

The review layer coordinates user actions, recording lifecycle, and presentation. Media adapters use the shared frame and timing contracts and implement browser I/O. The `src/analysis/` modules group court detection and calibration, player tracking and movement, and rally metrics. Flight-plane and court-floor calibration share projective math and apply their own calibration rules. [Review boundary decision](decisions/0006-separate-algorithms-from-review.md) · [Recording analysis module decision](decisions/0010-organize-recording-analysis.md)

## From recording to result

1. App passes the chosen file or link to `useRecordingImport`. The hook calls `loadRecording`, which selects a source adapter and returns `ReviewMedia`. The hook owns cancellation and media disposal. A failed or cancelled import leaves the active recording available. [App](../src/review/App.tsx) · [Import workflow](../src/review/useRecordingImport.ts) · [Recording dispatch](../src/media/recording.ts)
2. A capture source supplies a verified `FrameIndex`. A presentation source supplies stable frame IDs and video time for rally review. The presentation adapter reads all fragment headers before indexing a fragmented MP4. `FrameViewer` requests an image by frame ID, closes the bitmap after use, and reports decoded-frame readiness. Mark coordinates use oriented source pixels. [Media contract](../src/media/contracts.ts) · [AVC source](../src/media/avc-source.ts) · [Frame viewer](../src/review/FrameViewer.tsx)
3. `useSmashReview` owns calibration and candidate drafts, their revisions, and result export. It builds typed inputs through the review model, evaluates each shot, and ranks the reviews. `useSmashPlayback` owns frame position, readiness, and replay timers. Ranking supplies the replay frame IDs. [Smash workflow](../src/review/useSmashReview.ts) · [Review model](../src/review/model.ts) · [Playback](../src/review/useSmashPlayback.ts)
4. App holds the rally session across view switches. `RallyWorkspace` edits the draft and calls the rally analysis facade for the current frame. The video link dialog holds YouTube marks and bookmarks by video ID. Its reference panel displays duration and stroke count from the entered video times. An attached MP4 opens frame review and retains the source link. [Rally workspace](../src/review/RallyWorkspace.tsx) · [Link dialog](../src/review/VideoLinkDialog.tsx) · [Reference panel](../src/review/ReferenceRallyPanel.tsx)
5. Presentation-time recordings open `AutomaticCourtWorkspace`. It calls `detectCourt` to sample oriented frames and fit the active court in a worker. With a court result, it starts player tracking and active-play analysis. The player tracking worker decodes frames sequentially, calls `detectPlayers` on selected frames, and publishes near-side tracks during processing. A native video element plays the source file and reports the presentation time of each displayed frame. The workspace uses that time to select overlays. The indexed reader handles paused frame inspection. Closing or replacing the recording cancels analysis and releases the video source. [Automatic workspace](../src/review/AutomaticCourtWorkspace.tsx) · [Playback decision](decisions/0008-use-native-video-for-recording-playback.md) · [Player tracking worker](../src/analysis/players/player-tracking.worker.ts) · [Active-play analysis](../src/analysis/rally/analyze-active-play.ts)

## Browser and Android preview

Both previews use the React entry point and the local AVC adapter and worker. The Android preview activity serves the production bundle from WebView assets and loads it with `preview=android`. That route opens files from the device through the system picker and sends review JSON to the host export bridge. The browser exports the same payload as a download. [React entry point](../src/main.tsx) · [Android activity](../android/app/src/main/java/com/smartsmash/preview/MainActivity.java) · [Android preview decision](decisions/0003-package-the-android-preview.md)

## Extension guides

### Add a video source

1. Add a source variant to `RecordingImport` and route it to a media adapter. For a link source, add parsing and validation and connect selection through `VideoLinkDialog`. [Recording dispatch](../src/media/recording.ts) · [Link adapter](../src/media/video-link.ts) · [Link dialog](../src/review/VideoLinkDialog.tsx)
2. Implement `ReviewMedia` with stable frame IDs, oriented geometry, abortable frame reads, and disposal. Return the presentation variant for video time. To return the capture variant, establish source-linked capture evidence and call `indexFrames` with the verified map. [Media contract](../src/media/contracts.ts) · [Source-linked media decision](decisions/0002-source-linked-media-evidence.md) · [Linked video timing decision](decisions/0005-video-time-for-linked-rally-review.md)
3. Verify accepted and rejected input, cancellation, and a successful import through the reviewer. [Source parsing tests](../tests/unit/video-link.test.ts) · [Import scenarios](../tests/e2e/reviewer.spec.ts)

### Add a rally metric

1. A stroke rate needs cumulative strokes and elapsed time. Add its calculation and typed result to `strokeMetricsAt`. Convert microseconds explicitly and define the result for an unavailable or zero elapsed time. Add position-based metrics in the player movement module, where projected positions and coverage are available. [Stroke metrics](../src/analysis/rally/stroke-metrics.ts) · [Player movement](../src/analysis/players/player-movement.ts)
2. Expose the result through `rallyFrame` and render it through `RallyOverlays`. For a metric offered on manual YouTube references, use the reference module's millisecond contract. [Rally composition](../src/analysis/rally/analyze-rally.ts) · [Rally display](../src/review/RallyOverlays.tsx) · [Reference rallies](../src/analysis/rally/reference-rally.ts)
3. Add an independently calculated expectation and an unavailable-data case. Verify any displayed result through the reviewer. [Rally unit tests](../tests/unit/rally.test.ts) · [Reviewer scenarios](../tests/e2e/reviewer.spec.ts)
