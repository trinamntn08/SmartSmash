# Extract the pipeline into `src/flow/`

## Outcome

A developer can copy `src/flow/` into another TypeScript repository, register two nodes and run a graph there. A repository that also needs badminton analysis can reuse the same presets, stage definitions and result types by supplying its own recording and analysis services. SmartSmash becomes the first consumer of both entry points.

## Scope and acceptance criteria

| Proposed location | Responsibility |
| --- | --- |
| `src/flow/index.ts` | Public API for defining typed nodes, reading and validating graph JSON, and running, cancelling and inspecting a graph. A consumer supplies its own port types and execution context. |
| `src/flow/badminton/index.ts` | Public API for the badminton stage registry, development and automatic replay presets, evidence types, and mapping run results to replay fields. Owns the stage IDs, ports and defaults used by saved graphs. |
| `src/analysis/flow/browser/` | SmartSmash adapter. Opens recordings, supplies detector and worker implementations, resolves packaged assets, attaches build provenance, and forwards progressive results to the existing screens. |

Imports point from SmartSmash into the module and from badminton into the general engine. Every import inside `src/flow/`, including type-only imports, must resolve inside that directory or to a documented portable dependency. The engine entry point loads independently of the badminton entry point. The target runtime for the first extraction is modern browsers and the repository's supported Node 24 runtime.

## Steps and dependencies

1. **Capture compatibility fixtures on the implementation baseline.** Save a version-1 Pipeline Builder workspace and graph with two detector branches. Record the selected branch, stage catalog and stable diagnostic fields. Run the full preset and ordinary automatic replay on the same local recording and retain expected outcomes for comparison. Keep footage and generated reports local.
2. **Extract graph contracts and validation.** Move the graph document, version references, outcomes, registry helpers and compiler into `src/flow/`. Make the registry accept a consumer-defined map from schema names to value types so TypeScript can still check each algorithm's inputs and output. Move the existing badminton schema map and shared evidence types into the badminton entry point. Update player and shuttle workers that currently import them in the reverse direction. [Current contracts](../../src/analysis/flow/contracts.ts) · [Typed node definitions](../../src/analysis/flow/registry.ts)
3. **Separate execution from replay interpretation.** Move scheduling, input resolution, progress, cancellation, timing and cache reuse into the engine. Let the caller supply the source identity and provenance used for cache scoping. Expose read-only access to node outcomes and their connected producers so the badminton layer can select the right branch and build the existing replay snapshot even when inspection exports are disabled. Keep frame indexing, court-failure mapping and replay port selection in the badminton layer. [Current runner and snapshot logic](../../src/analysis/flow/run-flow.ts)
4. **Move the full pipeline behind the badminton entry point.** Relocate both preset families and the stage definitions. Derive narrow, typed host interfaces from the calls those stages make today, starting with court fitting and player detection, then shuttle, audio and rally analysis. Wire the existing implementations into those interfaces in SmartSmash. Keep worker creation, media decoding, model URLs, Android asset disposal and the Vite virtual build module in the adapter. [Stage registry](../../src/analysis/flow/stages/index.ts) · [Automatic replay adapter](../../src/analysis/flow/browser/automatic.ts)
5. **Switch consumers and retire transitional exports.** Migrate the Pipeline Builder, review workspaces, diagnostics script, workers and tests to the public entry points or browser adapter. Keep imports working at each checkpoint. Update architecture and extension docs once the old internal paths have no callers. [Builder](../../src/rd-pipeline/PipelineBuilder.tsx) · [Review workspace](../../src/review/AnalysisFlowWorkspace.tsx) · [Diagnostics consumer](../../scripts/rd/flow-review-browser.ts)

## Verification

- **Portability gate.** Copy only `src/flow/` to a temporary project outside the checkout. Compile there with TypeScript and run a two-node graph with a new schema in Node 24. Import the badminton entry point separately, validate the bundled presets and execute a stage with a deterministic host. Run with independently resolved dependencies and no SmartSmash path aliases, Vite plugin, React, model files or repository parent imports.
- **Compatibility gate.** Reopen the saved workspace, edit and run both branches, and export diagnostics. Compare resolved graph JSON, node statuses and reasons, frame-linked artifacts and the selected replay branch. Compare stable outputs separately from generated run IDs, timings and build fingerprints. Exercise cache reuse, required and optional missing inputs, cancellation and switching recordings. Verify ordinary replay still forwards progressive results and the packaged Android configuration still uses one analysis worker at a time.
- **Repository checks.** Run `npm run typecheck`, the unit suite scoped to this checkout (`npx vitest run --dir tests/unit`), `npm run test:e2e -- --workers=1`, `npm run build` and `npx vite build --mode rd-pipeline --outDir .tmp/portable-flow-builder`. Compare the full preset on the same recording used in step 1, including unavailable results.

## Handoff

Planned against `main` at `e393b6d`, where stages are already split by responsibility. The first implementation checkpoint is the compatibility capture in step 1. The portability gate is the criterion for extracting this directory into its own repository later.
