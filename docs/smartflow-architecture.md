# SmartFlow codebase

**SmartFlow** is the software. A **workflow** is the set of connected steps you build and run with it. The [browser editor](../src/rd-pipeline/main.tsx) and [Windows host](../integrations/smartflow-desktop/main.cpp) use the same [pinned Sandbox source](../integrations/smartflow-desktop/sandbox.lock.json). The [TypeScript bridge](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/sandbox.ts) registers typed ports with the WebAssembly engine, which checks wiring and schedules work. SmartSmash binds stage implementations and owns media, worker callbacks, diagnostics and cached artifacts.

The Windows host embeds the Sandbox widget and runs the native Qt scheduler. Each operation receives JSON on stdin. The [trusted worker](../scripts/rd/desktop-operation.mjs) uses the existing FFmpeg court command or a local Chrome instance for a browser-backed step. Closing the job terminates its decoder processes. A [schema 2 adapter](../src/rd-pipeline/sandbox-exchange.ts) maps versioned references and retains supported workspace layout. [Build and exchange instructions](../DEVELOPMENT.md#native-smartflow-editor)

## Editing and single-step hosts

The [review editor](../src/review/AnalysisFlowGraphEditor.tsx) and [SmartFlow editor](../src/rd-pipeline/SmartFlowEditor.tsx) use the Sandbox SDK to add, replace and remove steps and change connections. Rewiring validates a draft with the displaced wires removed. The review editor can remove just one occurrence of a duplicate ID. Both use the compiled graph limits.

The [canvas](../src/rd-pipeline/PipelineCanvas.tsx) supplies the visible port counts and surface dimensions to the shared placement and viewport functions. Automatic placement skips tall cards. A chosen context-menu location stays explicit. [History](../src/rd-pipeline/workspace-history.ts) binds the SDK reducer to the browser workspace. Recording state, panel extensions and local storage stay in SmartSmash.

The [desktop adapter](../src/analysis/flow/browser/desktop-operation.ts) opens and disposes media and checks recording identity. The SDK resolves the requested method and validates inputs before dispatch. The [native registry](../integrations/smartflow-desktop/registry.cpp) selects integer-only checks on drafts and interprets badminton outcomes. Sandbox handles the child process, progress, previews, terminal message and exit status.

## How the engine runs two steps

The repository includes a standalone example that reads the number **21**, doubles it and checks that the result is **42**. These two steps come entirely from the example application. Following them through the code shows what the engine provides. [Complete example](../tests/fixtures/flow-consumer.ts)

| Piece | What it means in the example |
| --- | --- |
| **Workflow** | Stored as a graph in JSON (the `FlowGraph` type). Each step is a node in that graph. This example has two steps, `read` and `double`. Its one connection sends `read.value` to `double.input`. A *port* is one of these named inputs or outputs. |
| **Registry** | A map the application builds from step definitions. The workflow names the step and algorithm versions. The registry supplies their code and declares that both ports carry `number@1`. |
| **Context** | Data or services the application makes available during a run. Here it supplies the starting number and a source ID. This lets the same workflow run against different inputs. |
| **Runner** | The object the application creates with the registry and context. Calling `runner.run(graph, onUpdate)` starts execution, sends snapshots to the callback and resolves to the final snapshot. |

1. **Check the wiring.** At the start of a run, `prepareFlow` resolves each step and algorithm, checks settings and registers ports with Sandbox. Sandbox checks dependencies and returns their order. `compileFlow` exposes the same checks to editors without retaining a run session. A missing input, incompatible port or circular connection produces a diagnostic before either step runs. [Workflow validation](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/validate-flow.ts)
2. **Pass the value.** Sandbox dispatches `read` first because it needs no input. The runner invokes the registered method. When it returns 21, the runner supplies that value to `double`, which returns 42. A result attached to a step’s output is called an *artifact*. If a step cannot produce a required value, its dependent step is marked blocked, with a reason. [Runner](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/run-flow.ts)
3. **Observe the result.** A snapshot reports the run state and each step’s status. The example enables `inspection: true`, so it can also read the value 42 from the final snapshot’s artifacts. The caller can await `runner.cancel()` to stop ongoing work and call `runner.dispose()` when it is finished with the runner. [Snapshot and outcome types](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/contracts.ts)

## Where to make an engine change

| If you are changing… | Start here |
| --- | --- |
| What callers can import, or the shape of workflows and run reports | [Public API](../src/flow/index.ts) and [shared types](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/contracts.ts) |
| How an application declares a step’s ports, algorithms and settings | [Node factory and contracts](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/registry.ts). To add a step to your own application, call `createNodeFactory` there and register the resulting definition. |
| Which workflows or proposed connections are valid | [Validator](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/validate-flow.ts). An editor can call `connectionIssue` for one proposed wire or `compileFlow` for the whole workflow. |
| Which step is ready and how the engine handles cancellation | [Sandbox coordinator](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/src/flow/execution/portableRun.cpp) and [bridge](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/sandbox.ts). Follow the [update checklist](plans/sandbox-engine.md) for shared changes. |
| How the host starts a worker and handles progress, completion or abort | [Runner](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/run-flow.ts). With streaming enabled, a step can consume partial output while its producer is still running. [Partial outputs](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/partial-outputs.ts) · [Previews](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/flow-previews.ts) |
| How repeat runs reuse work | The [runner](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/run-flow.ts) builds a key from the source identity, execution metadata, step and algorithm versions, settings and connected inputs. The [in-memory cache](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/src/artifact-cache.ts) keeps completed results within size and entry limits. |

## How the editor uses the engine

```mermaid
flowchart TD
    Editor[SmartFlow editor] -->|workflow edits| Workspace[Workspace document and undo history]
    Editor -->|run the workflow| Session[useFlowRun]
    Session --> Adapter[Application adapter]
    Adapter -->|step registry and context| Runner[Sandbox TypeScript runner]
    Runner -->|typed connections and events| Engine[Sandbox WebAssembly]
    Engine -->|ready step| Runner
    Runner -->|run snapshots| Session
    Session -->|status, timing and outputs| Editor
```

- **Editing.** `SmartFlowEditor` owns the current selection and coordinates changes from the canvas and inspector. The workspace holds the workflow alongside positions, zoom and panel layout. Moving a box updates its position. Rewiring a box changes the workflow’s connections and clears the previous run from view. [Editor component](../src/rd-pipeline/SmartFlowEditor.tsx) · [Canvas](../src/rd-pipeline/PipelineCanvas.tsx) · [Inspector](../src/rd-pipeline/StepInspector.tsx)
- **Saving.** The editor can export just the workflow for reuse, or the whole workspace to restore the layout as well. Undo history and browser autosave belong to the editor. A caller running the engine on its own only needs the workflow, its registered steps and the run context. [Workspace format](../src/rd-pipeline/workspace-document.ts) · [Undo history](../src/rd-pipeline/workspace-history.ts) · [Autosave](../src/rd-pipeline/workspace-storage.ts)
- **Running.** `useFlowRun` asks the application adapter to create one session per open recording. The adapter supplies the registry and services for that recording. The hook passes snapshots back to the editor, ignores late updates from an invalidated run and disposes the session when the recording changes. [Run hook](../src/rd-pipeline/useFlowRun.ts) · [Adapter](../src/analysis/flow/browser/index.ts)
- **Displaying results.** The canvas and timing chart use node IDs to connect each status or duration to a box. The viewer interprets application-specific output for the selected step. This is the part to replace when building a viewer for a different kind of data. [Timing chart](../src/rd-pipeline/ExecutionGantt.tsx) · [Viewer](../src/rd-pipeline/PipelineViewer.tsx)

For a standalone integration, start with the engine’s API guide and the two-step example. Run `npm ci` to build `@smartflow/sdk`. The portability test installs that package with the entry point and example in a fresh TypeScript project, compiles them and runs the result. [Engine API guide](../src/flow/README.md) · [Standalone example](../tests/fixtures/flow-consumer.ts) · [Portability test](../tests/unit/flow-portability.test.ts)
