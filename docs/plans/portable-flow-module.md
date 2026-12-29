# Portable flow engine and badminton pipeline

This record describes the initial extraction. The [shared SDK](shared-sdk.md) now owns the portable implementation.

## Outcome

A developer can copy `src/flow/` into another TypeScript repository, register two nodes and run a graph there. A repository that also needs badminton analysis can reuse the same presets, stage definitions and result types by supplying its own recording and analysis services. SmartSmash becomes the first consumer of both entry points.

## Scope and acceptance criteria

| Location | Responsibility |
| --- | --- |
| `src/flow/index.ts` | Public API for defining typed nodes, reading and validating graph JSON, and running, cancelling and inspecting a graph. A consumer supplies its own port types and execution context. |
| `src/analysis/badminton/index.ts` | Public API for the badminton stage registry, development and automatic replay presets, evidence types, and mapping run results to replay fields. Owns the stage IDs, ports and defaults used by saved graphs. |
| `src/analysis/flow/browser/` | SmartSmash adapter. Opens recordings, supplies detector and worker implementations, resolves packaged assets, attaches build provenance, and forwards progressive results to the existing screens. |

SmartSmash supplies recording services to the badminton stages. The stages consume the engine through `src/flow/index.ts`. Every engine import, including type-only imports, resolves inside `src/flow/`. The supported runtimes are modern browsers and Node 24.

## Steps and dependencies

1. **Capture compatibility fixtures on the implementation baseline.** Save a version-1 SmartFlow workspace and graph with two detector branches. Record the selected branch, stage catalog and stable diagnostic fields. Run the full preset and ordinary automatic replay on the same local recording and retain expected outcomes for comparison. Keep footage and generated reports local.
2. **Extract graph contracts and validation.** Move the graph document, version references, outcomes, registry helpers and compiler into `src/flow/`. Make the registry accept a consumer-defined map from schema names to value types so TypeScript can still check each algorithm's inputs and output. Move the existing badminton schema map and shared evidence types into the badminton entry point. Update player and shuttle workers that currently import them in the reverse direction. [Current contracts](../../src/analysis/badminton/ports.ts) · [Typed node definitions](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/9efb7b46bf2b011752b93244c30136d2910af479/sdk/typescript/src/registry.ts)
3. **Separate execution from replay interpretation.** Move scheduling, input resolution, progress, cancellation, timing and cache reuse into the engine. Let the caller supply the source identity and provenance used for cache scoping. Expose read-only access to node outcomes and their connected producers so the badminton layer can select the right branch and build the existing replay snapshot even when inspection exports are disabled. Keep frame indexing, court-failure mapping and replay port selection in the badminton layer. [Graph runner](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/9efb7b46bf2b011752b93244c30136d2910af479/sdk/typescript/src/run-flow.ts) · [Replay projection](../../src/analysis/badminton/runner.ts)
4. **Move the full pipeline behind the badminton entry point.** Relocate both preset families and the stage definitions. Derive narrow, typed host interfaces from the calls those stages make today, starting with court fitting and player detection, then shuttle, audio and rally analysis. Wire the existing implementations into those interfaces in SmartSmash. Keep worker creation, media decoding, model URLs, Android asset disposal and the Vite virtual build module in the adapter. [Stage registry](../../src/analysis/badminton/stages/index.ts) · [Automatic replay adapter](../../src/analysis/flow/browser/automatic.ts)
5. **Switch consumers and retire transitional exports.** Migrate SmartFlow, review workspaces, diagnostics script, workers and tests to the public entry points or browser adapter. Keep imports working at each checkpoint. Update architecture and extension docs once the old internal paths have no callers. [SmartFlow](../../src/rd-pipeline/SmartFlowEditor.tsx) · [Review workspace](../../src/review/AnalysisFlowWorkspace.tsx) · [Diagnostics consumer](../../scripts/rd/flow-review-browser.ts)

## Verification

- **Portability gate.** Copy only `src/flow/` to a temporary project outside the checkout. Compile there with TypeScript and run a two-node graph with a new schema in Node 24. In a second temporary project, copy both the engine and `src/analysis/badminton/`, import the badminton entry point, validate the bundled presets and execute a stage with a deterministic host. Run with independently resolved dependencies and no SmartSmash path aliases, Vite plugin, React, model files or repository parent imports.
- **Compatibility gate.** Reopen the saved workspace, edit and run both branches, and export diagnostics. Compare resolved graph JSON, node statuses and reasons, frame-linked artifacts and the selected replay branch. Compare stable outputs separately from generated run IDs, timings and build fingerprints. Exercise cache reuse, required and optional missing inputs, cancellation and switching recordings. Verify ordinary replay still forwards progressive results and the packaged Android configuration still uses one analysis worker at a time.
- **Repository checks.** Run `npm run typecheck`, the unit suite scoped to this checkout (`npx vitest run --dir tests/unit`), `npm run test:e2e -- --workers=1`, `npm run build` and `npx vite build --mode rd-pipeline --outDir .tmp/portable-flow-builder`. Compare the full preset on the same recording used in step 1, including unavailable results.

## Verified extraction

Implemented from `main` at `87a03dd` on `refactor/portable-flow`. The [standalone engine guide](../../src/flow/README.md) and [badminton guide](../../src/analysis/badminton/README.md) document the entry points and host contracts.

- `npm run typecheck` passed. `npx vitest run --dir tests/unit --maxWorkers=1` passed all 172 tests. The portability test copied only the module and a consumer fixture outside the repository, compiled with strict NodeNext settings and declaration output, and executed both a custom two-node graph and automatic badminton replay in Node 24. [Consumer fixture](../../tests/fixtures/flow-consumer.ts)
- All 30 Chrome tests passed with one worker in an isolated checkout of the final source. On `aTuan.mp4`, the 14-entry catalog, resolved graph, all 13 full-preset outcomes, and the saved two-detector workspace matched the baseline. The keyboard-selected branches showed four and five boxes on the same decoded frame. Ordinary replay exported identical JSON for 11 rally intervals. Court overlays, map positions, player distances and replay statistics matched at four exact source frames.
- `npm run build` and `npx vite build --mode rd-pipeline --outDir .tmp/portable-flow-builder` passed. All four production worker files, the four packaged model, license and WASM files, and all five SmartFlow workers matched their baseline checksums. The production build uses the automatic replay entry point, while SmartFlow loads the development catalog.

## Review follow-up

The flow and documentation reviews in issue #3 were based on `main` at `e7710bf`. Both were integrated on `refactor/integrate-flow-review`. [Review attachments](https://github.com/trinamntn08/SmartSmash/issues/3)

- **Engine.** The cache and the hashing moved out of the runner into `artifact-cache.ts` and `digest.ts`. A run that stops early always marks its unfinished steps `cancelled`. An exception from the update callback no longer fails the run. `cancel()` resolves once every started run has stopped. Graph diagnostics name the broken limit and the nodes on a cycle. Outcomes can carry a stable `code`.
- **Badminton module.** Each stage declares its contract apart from its code, so the catalog and validation need no recording. The replay step and the run projection read one table of replay ports. The runner is `createBadmintonRunner`, and `contracts.ts`, `registry.ts` and `run-flow.ts` became `ports.ts`, `define-node.ts` and `runner.ts`. Player detection checks that its frame plan and frame evidence describe the same frames. The host owns the shuttle analysis scale.
- **Tests.** `flow-engine.test.ts` and `flow-stages.test.ts` cover the engine on its own and the stages against a deterministic host.

Integration added coverage for two cycles joined by a one-way connection, dotted node and port names, and a projection that throws during progress or completion. Graph validation reports each cyclic group separately and identifies the missing input even when two endpoints have the same dotted spelling. A projection exception rejects the run after its active jobs settle.

On Node 24, type checking and all 200 unit tests passed, including standalone compilation and execution and the automatic replay adapter tests. The stage catalog and all three presets serialized identically to the extraction baseline. Both the production app and SmartFlow built successfully.

All 30 Chrome tests passed with one worker in an isolated copy of the staged source. On `aTuan.mp4`, the full preset reproduced all 13 stage outcomes and their evidence. Reopening the saved two-detector workspace reproduced both branches and their four and five boxes on the same frame. Ordinary replay exported identical JSON for 11 rally intervals and matched the saved overlays, distances and statistics at four inspected frames.

## Engine isolation

The original consumer test copied the engine and the badminton stages together. The regression test now builds two clean TypeScript ESM projects outside the checkout. The first copies only `src/flow/`, emits declarations and runs a two-node arithmetic graph in Node 24, returning 42. The second also copies `src/analysis/badminton/`, validates both development presets and runs automatic replay against a deterministic host. [Portability test](../../tests/unit/flow-portability.test.ts)

Type checking, all 201 unit tests, the public reference test and both the production and SmartFlow builds passed. All 30 Chrome tests passed in an isolated copy, including editing and reopening a saved graph, running SmartFlow on a recording and opening ordinary automatic replay.
