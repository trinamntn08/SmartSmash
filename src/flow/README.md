# SmartFlow SDK in SmartSmash

[This entry point](index.ts) re-exports the [Sandbox TypeScript SDK](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/fdf17d0409a611490c3caad3af36d26b027d9c40/sdk/typescript/README.md). Run `npm ci` or `npm run sandbox:prepare` to compile the SDK and its embedded WebAssembly module from the [same revision](../../integrations/smartflow-desktop/sandbox.lock.json). The generated package lives under `node_modules/@smartflow/sdk`. Use the Sandbox build instructions for a standalone application.

Sandbox owns validation, scheduling, streaming coordination, previews and the per-runner cache. Use `portableLimits` to query the compiled limits. SmartSmash supplies recording services, badminton registrations, worker lifetimes and product-specific diagnostics. The [workspace adapter](../rd-pipeline/sandbox-exchange.ts) keeps legacy drafts editable and checks imported steps against the local catalog.

The [editing and single-step hosts](../../docs/smartflow-architecture.md#editing-and-single-step-hosts) consume the SDK graph editing functions, placement rules, history and operation dispatcher. Use `@smartflow/sdk/workspace` for layouts and history and the main package for step and connection edits.

<a id="run-a-graph"></a>

## Run a workflow

Import `createNodeFactory`, `compileFlow` and `createFlowRunner` from [index.ts](index.ts).

1. Define a map of versioned schema names to payload types and a context type. Call `createNodeFactory<Ports, Context>()` once. The returned function checks each algorithm against the input and output types of its declared ports. Use `noSettings` for an algorithm without parameters and `numberSettings` for numeric ones.
2. Register definitions in a map keyed by contract ID. The TypeScript API takes a SmartSmash version-1 graph. The [editor adapter](../rd-pipeline/sandbox-exchange.ts) converts between this format and Sandbox schema 2 for file exchange. It specifies node IDs, versioned contracts and algorithms, parameters, and edges between named ports. Call `compileFlow(graph, registry)` to check a saved workflow before running it.
3. Create a runner with the registry, context, provenance and optional settings. Set `context.source` to a stable, JSON-serializable input identity. Include settings that change results in the node parameters or provenance so cache keys change with them. Use compact JSON-compatible outputs when caching.
4. Call `runner.run(graph, onUpdate)`. Its promise resolves to the final snapshot. Enable `inspection: true` to include node artifacts and timings. Call `runner.dispose()` to release its cache when the session closes.

An algorithm returns `ok` with a value, or `insufficient-evidence`, `unsupported-input` or `execution-error` with a `reason` for a person. Add a `code` when callers need to branch on the cause.

## Stream one input

Set `streaming: true` on the runner. A producer can call `context.publishPartial?.(value)` with successive immutable, cumulative prefixes of its output. A consumer opts in with the required port name in its algorithm's `streamInput` or in the second argument to a stage contract's `implement`. Once the producer has published and all other connected inputs are settled, the runner can overlap that consumer with the producer. With the default single execution slot, one pair of heavyweight stages can overlap. An incremental CPU consumer can set `lightweight: true` to process those results without occupying a heavyweight slot.

When `context.inputUpdates` is available, iterate `context.inputUpdates(port)` to read cumulative values through completion. A slow consumer may skip intermediate prefixes. Use the ordinary input value when all producers have finished. Inspection exposes provisional artifacts while the step is running. The terminal outcomes determine cache entries and release downstream batch steps.

An aggregate node can provide a synchronous `preview(inputs, params, context)` in its implementation options. It receives the latest available values on its connected ports once the required inputs have values. Return `undefined` until the inputs support a preview. Returning a value starts the node's inspection span and exposes that value while other inputs finish. Changes to wired evidence refresh the preview. The final algorithm uses settled inputs and its result is eligible for caching. A rerun served entirely from cache skips preview execution.

## Build an editor

The engine carries what a workflow editor shows, so the editor keeps no tables of its own.

- A node declaration and each of its algorithms accept a `title`. `numberSettings` accepts a `label` beside each parameter's default and range, and the returned reader exposes the table as `settings.parameters`.
- `connectionIssue(graph, registry, from, to)` checks that the endpoints and contract versions exist, the ports have matching schemas, and the new edge would introduce no cycle. A `null` result means these checks passed.
- Replace any existing edge into the destination port when applying the edit. For a rewire, remove the old edge as well. Check the resulting edge count against `flowLimits.edges`. `readFlowGraph` enforces this limit and `flowLimits.nodes` when reading the finished workflow.

## Declare a node before its code

`defineNode.contract({...})` declares a node's ID, version, ports, and each algorithm's version and settings. Call the contract's `implement` with one `run` function per algorithm to get a runnable definition. `compileFlow` accepts a registry of contracts, so an editor can list and validate nodes before the services they need exist.

## Cancel and observe a run

- Starting a new run supersedes the active one without waiting for its algorithms to stop. `await runner.cancel()` resolves once every started run has stopped. Wait for it when the next step needs the previous work to have released its resources.
- A run that stops early, cancelled or failed, reports its unfinished nodes as `cancelled`.
- An exception thrown by `onUpdate` does not fail the run. Pass `onUpdateError` to receive it. Without a handler it is rethrown outside the run.
- To derive your own result type from each snapshot, use `createProjectedFlowRunner` and supply a projection. It receives the snapshot, the compiled nodes and their artifacts. If it throws, the run rejects after its active jobs stop.
