# SmartSmash project instructions

Use the [repository map](../../AGENTS.md#repository-map) and [commands](../../AGENTS.md#commands). Read the [goals](../../GOALS.md), [current status](../status.md) and [algorithm contracts](../algorithms.md) before changing behavior. Start with recording import, replay, SmartFlow or the [Sandbox bridge](../../src/flow/README.md) as appropriate. Record dependent work in one [implementation plan](../../PLANS.md) under `docs/plans/`.

## developer

### UI

Own the assigned React UI, normally `src/review/` or `src/rd-pipeline/` and matching `tests/e2e/` specs. For Windows editor changes use the [native host](../../integrations/smartflow-desktop/main.cpp) and check the affected interaction in Qt. Reuse existing components and hooks. Coordinate changes to media, graph, analysis, measurement and persistence contracts. Run `npm run typecheck` and the affected Playwright spec in Chrome. Check keyboard and screen-reader access, and undo, redo and restore where applicable.

### Domain

Work in `src/flow/`, `src/analysis/`, `src/measurement/`, `src/geometry/` or `src/media/` and their unit tests. Keep the WebAssembly bridge portable and badminton stages in `src/analysis/badminton/`. Sandbox owns dependency scheduling. Coordinate shared changes through the [tested pair and update procedure](../plans/sandbox-engine.md). Preserve automatic analysis from a single recording and report insufficient evidence when a metric is unavailable. Coordinate worker messages and shared schemas. Run `npm run typecheck` and `npm run test:unit`. Include `npx vitest run tests/reference` for measurement or timing changes and affected Chrome tests for import, playback or worker changes.

### Acceptance tests

Use [fixture setup](../../DEVELOPMENT.md#development) and assigned paths in `tests/`. Pair Vitest assertions in `tests/unit/` with Playwright checks in `tests/e2e/` when a failure crosses the engine and editor. Keep private recordings outside Git. Serialize builds and browser suites that share outputs or ports.

## tester

### Domain trials

Start with a working graph. Vary wiring, unavailable operations, cache inputs, cancellation and superseded runs where relevant. Check that previews never replace settled outputs. Compare retained data, results and diagnostics.

Exercise workflow validation, analysis and worker failures. Include unsupported recordings, insufficient evidence and partial versus final results where affected. For the [two sampling steps](../../tests/e2e/rd-pipeline.spec.ts), connect the recording source to both steps. Remove the edge to the slow step and check the missing input diagnostic. Restore the edge, rerun and compare the two sets of sample times.

### UI trials

Vary focus, invalid edits, workflow switches, undo and redo, rapid reruns and cancellation where relevant. Compare the interface with the saved document and current run. Check restore in the same isolated profile.

Use Chrome with a fresh browser context and disposable fixtures. Check invalid imports, retry, seeking and synchronization between frames and overlays. In `rd-pipeline.html`, open the same sampling workflow with the slow step disconnected. Connect it, check that the warning clears and try undo and redo. Run on the generated recording, compare the export with the canvas and inspector, then reload in the same context to verify restore.

## reviewer

Trace the affected recording, replay, SmartFlow, worker or measurement path. Check timing and geometry evidence, workflow compatibility, restore, cancellation, cache identity and worker transport. Distinguish Chrome results from Android device and native viewer checks. Use the [development guide](../../DEVELOPMENT.md) for platform evidence.
