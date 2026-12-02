# Local SmartFlow

## Outcome

Open a supported local AVC recording in a dedicated Windows window, edit and save a branched badminton analysis graph, and inspect each branch against the same source frame. Select a step in the execution Gantt to inspect its inputs and output.

## First milestone

- Start with the near-side player graph. Add, move, wire, reconnect and remove typed nodes with undo and redo. Save and reopen the graph and its workspace layout. Accept the existing SmartSmash graph JSON files.
- Inspect court fit and sampled person boxes from the selected branch in the exact-frame viewer. Show missing inputs, unsampled frames and unavailable evidence explicitly. Keep the graph, viewer, inspector and timeline on the same run and node.
- Record scheduler readiness, invocation and terminal timestamps on a monotonic run clock. Reused, blocked and cancelled-before-start steps have no invocation span. Export a diagnostic trace for completed, failed and cancelled runs.
- Open SmartFlow separately on Windows through `npm.cmd run smartflow`. A dedicated browser session serves the R&D build and local model over loopback. Normal web and Android replay use their bundled graph from one recording.

## Steps and dependencies

1. Add opt-in inspection to the existing runner. Share node and port artifact IDs and run-relative times with the UI. Keep artifact payloads outside the semantic graph, and keep the original replay projection for existing consumers.
2. The UI builder owns the new canvas, viewer, split panels, inspector and workspace document under `src/rd-pipeline/`. The launcher and Vite mode build and serve only this entry and its model files. The primary agent owns the shared contracts and integration.
3. Use a generated fragmented or no-court control for portable workflow checks and an authorized rear-court clip for exact-frame output. Check queue and invocation ordering through controlled runner fixtures. Run the existing automatic replay and media checks.
4. In a later milestone, verify resource ownership before allowing heavyweight branches to overlap. Exercise full badminton branches and compare advanced Studio Engine profiling and partial execution gestures against a multi-step native reference.

## Verification

- Before loading a recording, Chrome showed all 14 connections in the near-side preset and all 31 in the full badminton preset. The inspector supported keyboard reconnection. The SmartFlow regression imports a custom graph, wires a missing input, checks undo and redo, then opens a clip and runs the edited graph. Type checking, 171 unit tests, the SmartFlow and analysis flow Chrome specs, and the production build passed.

- `npm.cmd run rd:pipeline` opened a dedicated Chrome window. Closing the window stopped its loopback listener and removed its temporary profile and build. `npm.cmd run build` produced the ordinary app entry.
- On the full 2,079-frame `aTuan.mp4` recording, two detector nodes shared the same upstream evidence and a 700 ms sampling plan. The near-side crop produced four boxes at frame 1. The full-frame detector produced five at the same decoded frame ID. Each Gantt row selected its own node and overlay. The exported trace put both nodes at the same dependency-ready instant and placed the full-frame invocation after the near-side invocation. The sparse run withheld player tracking. Chrome reported no page errors or external HTTP origins during the run.
- On the controlled rally, normal production replay detected the court, completed tracking and exported two intervals automatically. Running an experimental recording-only graph in the separate workspace between two ordinary opens produced byte-identical normal replay exports. The ordinary production build ignored the experimental query parameter.
- The standalone Chrome regression exercises pointer wiring and node movement, undo and redo, workspace round-trip, frame retention, Gantt selection and cached rerun. The flow unit checks cover readiness while queued, independent results after failure, and cancellation before or during invocation.
- `npm.cmd run typecheck`, `npm.cmd run test:unit` (171 tests), `npm.cmd exec -- playwright test --workers=1` (30 tests), and the production build passed.

## Workspace restore

SmartFlow reopens at the last graph layout, including fractional zoom, pan, node positions, selected step and panel sizes. Autosave and manual import share the version-1 workspace format. The Windows launcher supplies a stable loopback origin and Chrome profile. The UI restores the document on startup and saves changes as they are committed.

An exported seven-node workspace matched its original JSON after closing and reopening Chrome. The restart tests compared node rectangles and connections at 53% zoom and covered an unreadable save and a canvas panned beyond the file-import bounds. Type checking, both builds and all 33 Chrome tests passed. A second launcher invocation recognized the open session.

## Results panel

The panel picker includes **Results**. It shares the viewer’s current frame and the active analysis run, so player distances and the court map can update alongside the graph, video, Gantt and inspector. Each panel’s picker can open a fifth view on the right. The workspace saves the chosen panels and their order. The previous full-screen Results setting opens with Results docked.

On the 5,445-frame recording, all five views fit together at 1900 × 1000 and 1440 × 900. With Recording selected, seeking beyond the tracked interval hid the player map and returning to frame 6 restored it. Chrome used one video element. An exported four-panel workspace reopened with its original positions and 53% zoom, and all five panels returned after saving the new arrangement. The Chrome regressions also cover swapping Results into the inspector’s slot, closing and reopening panels during playback, and the stacked mobile layout.

Type checking, all 36 Chrome tests, the production build and the SmartFlow build passed.

## Toolbar

The toolbar groups file operations in **File**. **Analysis workflow** selects the graph, and the run button changes to **Cancel analysis** while the graph is executing. Each panel’s display picker lists closed views under **Open alongside**.

On the 5,445-frame recording, the toolbar occupied one 59-pixel row at 1440 × 900. Chrome opened the recording through File, added a fifth panel, cancelled the run during player detection, exported its cancelled diagnostic trace and started a new run. Keyboard checks covered menu navigation, dismissal and focus returning to File.

Type checking and both builds passed. All 37 Chrome tests passed across the suite and the targeted rerun of the File menu test.

## Handoff

The first Windows milestone was implemented on `feat/rd-pipeline-builder` from SmartSmash `4fb1392`. The open follow-up is the multi-step reference comparison and resource-aware parallel execution in step 4. [Host decision](../decisions/0013-use-a-local-chrome-pipeline-workspace.md)
