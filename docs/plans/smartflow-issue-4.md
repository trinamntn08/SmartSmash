# SmartFlow editor integration

## Outcome

SmartFlow users can recover an edited graph after opening another workflow, workspace or graph file. The inspector explains invalid settings and unavailable analysis results. Editors can read names, parameter ranges, graph limits and port compatibility from the stage and engine contracts.

## Scope and acceptance criteria

- Undo and redo restore graph contents and node positions. Existing workspace files reopen, and edits made in one window survive a delayed save from an older edit in another.
- Loading a document clears the previous inspector draft even when the new graph shares the selected node and its parameter value. Arrow-key panning combines with an active pointer drag.
- Saved graphs that omit the contact sampling period keep the 32,000 µs default. The current Full badminton preset and the graph’s context menu and Delete shortcut remain available.
- Run diagnostics retain their cause codes, describe the evidence available, and identify the decoder and detector versions recorded in the lockfile.

## Steps and dependencies

1. Apply the behaviour and structure attachments in order on their stated base, then bring the combined change onto the current editor. [Issue 4](https://github.com/trinamntn08/SmartSmash/issues/4)
2. Verify the engine and badminton contracts, then exercise the editor against them. Cover the review findings with regression tests.
3. Run type checking, unit and Chrome tests, and both production builds. Check the user journeys against the current preset and graph editing shortcuts.

## Verification

- Type checking, all 274 unit tests, all 52 Chrome tests and both production builds passed on Node 24 in a clean copy of the integrated source. The unit command was `npm run test:unit -- --dir tests/unit --maxWorkers=1`. Playwright used one Chrome worker and a dedicated local server port.
- In the production SmartFlow build, the Full badminton preset completed court fitting, player tracking, shuttle tracking, rallies and replay on a 69.3-second match recording. The net and contact steps reported insufficient evidence. The exported run identified the decoder as `mp4box-2.6.0` and the detector runtime as `mediapipe-tasks-vision-1.2.3`, matching the lockfile.
- On a 3.2-second excerpt with competing court outlines, the exported diagnostic explained the ambiguity and the dependent tracking steps were blocked.
- Chrome verified a newer graph deletion survives an older window’s delayed zoom save. With storage near quota, two successive deletions persisted, including the second immediately before a reload. A window that closes while another writer holds the shared slot needs room for a separate record to save immediately. If storage rejects that write, the last successful save remains available.
