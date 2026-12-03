# How SmartFlow works

SmartFlow is the Windows editor for trying badminton analysis on a local recording. A **workflow** is a graph, or a set of connected steps. Each box on the canvas is a step (a *node*). Each line says which result one step passes to another. Moving a box changes how the graph looks. Changing a connection changes which evidence a step uses.

## What happens when you click Run analysis?

Take the built-in **Near-side players** workflow. Its job is to draw boxes around players and follow the same players through the replay. The diagram shows all seven steps and the main path between them.

```mermaid
flowchart LR
    A[Open recording] --> B[Sample frames]
    B --> C[Fit court]
    C --> D[Align frames]
    D --> E[Detect players]
    E --> F[Track players]
    F --> G[Replay overlays]
```

1. **Choose the frames.** The recording supplies a list of frames and their times in the video. The sampling step picks frames for finding the court and for looking for people.
2. **Locate the players.** The court step finds the playing area. The alignment step checks sampled frames for camera movement and cuts. The detector uses the frame plan, court fit and alignment to place boxes around people. The tracker uses those detections and the court fit to follow individual players across frames.
3. **Show the evidence.** Replay also receives the court fit, alignment and detections directly. As alignment produces batches of frames, detection and tracking can start. That is why the first boxes and labels can appear while analysis is still running.

The **Frame viewer** answers “Where was the player at this point in the video?” Select a detector to see its boxes on the frame you’re viewing. The **Execution Gantt** answers “When did this step run, and for how long?” Its clock starts when you run the analysis.

## Which part does what?

| Part | Its job |
| --- | --- |
| **Editor** | Runs in a dedicated Chrome window served locally by the Windows launcher. It draws the graph, lets you edit connections and settings, and shows run results. |
| **Badminton stages and presets** | Define what each step accepts and produces, which algorithms can perform it, and how the built-in workflows connect the steps. The editor reads these definitions to populate its menus and check connections, even before you open a recording. |
| **Flow engine** | Checks the graph and works out which steps can run next from the connections and available results. The same engine can run workflows for other sports or tasks. |
| **Browser adapter** | Connects the stages to the open recording and the code that can read frames, fit a court or run a detector. For an optional YOLO detector, it sends sampled images to a Python process through the local SmartFlow server. |

For example, the detector has an output called `detections`. The tracker has an input that accepts detections. Those connection points are called *ports*. The editor checks that their data types match. During a run, if the detector cannot supply the evidence the tracker requires, the engine marks the tracker as blocked and records the reason.

## What happens when you change the detector?

Switch the algorithm on **Detect players** and run the same recording again. The detector keeps its ports, so its connections still work. The engine can reuse earlier results it still holds for the same recording, settings and inputs, such as the court fit. It reruns the changed detector, then the tracker uses the new detections. This lets you compare algorithms on the same frames. SmartSmash’s regular replay uses its own bundled workflow.

## What gets saved?

| To keep… | Use… | What you get |
| --- | --- | --- |
| The analysis recipe | **Analysis workflow → Export graph JSON** | Steps, algorithm choices, settings and connections. The workflow menu also keeps locally saved workflows for reuse. |
| Your editing setup | **File → Save workspace** | The graph plus box positions, selection, pan, zoom and panel layout. SmartFlow also restores the last workspace automatically when you reopen it. |
| Evidence from one run | **File → Export diagnostics** | A snapshot with recording identity, step results, reasons and timings. |

The recording and the cache of reusable results belong to the open session. After restarting SmartFlow, reopen the recording and run the restored graph to see results again.

## Where to look in the code

- **Launch and edit a workflow.** [Windows launcher](../scripts/rd/launch-pipeline.mjs) · [Editor](../src/rd-pipeline/PipelineBuilder.tsx) · [Workspace format](../src/rd-pipeline/workspace-document.ts)
- **Follow a connection or change a preset.** [Near-side and full badminton graphs](../src/analysis/badminton/preset.ts) · [Stage catalog](../src/analysis/badminton/stages/index.ts)
- **Follow a run from button to result.** [Editor run session](../src/rd-pipeline/useFlowRun.ts) · [Browser adapter](../src/analysis/flow/browser/index.ts) · [Recording and inference services](../src/analysis/flow/browser/services.ts) · [Flow engine guide](../src/flow/README.md)
- **Try it or extend it.** [Launch and use SmartFlow](../DEVELOPMENT.md#local-smartflow) · [Add an analysis step](architecture.md#add-an-analysis-graph-step)
