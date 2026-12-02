# Flow

Copy this directory into a TypeScript ESM project to use the graph engine. It has no runtime package dependencies. Compile with a modern TypeScript target, such as ES2024 with NodeNext module resolution. The runner uses Web Crypto, a monotonic clock, structured cloning and abort signals, available in Node 24 and modern browsers on a secure origin.

## Run a graph

Import `createNodeFactory`, `compileFlow` and `createFlowRunner` from [index.ts](index.ts).

1. Define a map of versioned schema names to payload types and a context type. Call `createNodeFactory<Ports, Context>()` once. The returned function checks each algorithm against the input and output types of its declared ports. Use `noSettings` for an algorithm without parameters and `numberSettings` for numeric ones.
2. Register definitions in a map keyed by contract ID. A version-1 graph specifies node IDs, versioned contracts and algorithms, parameters, and edges between named ports. Call `compileFlow(graph, registry)` to check a saved graph before running it.
3. Create a runner with the registry, context, provenance and optional settings. Set `context.source` to a stable, JSON-serializable input identity. Include settings that change results in the node parameters or provenance so cache keys change with them. Use compact JSON-compatible outputs when caching.
4. Call `runner.run(graph, onUpdate)`. Its promise resolves to the final snapshot. Enable `inspection: true` to include node artifacts and timings. Call `runner.dispose()` to release its cache when the session closes.

An algorithm returns `ok` with a value, or `insufficient-evidence`, `unsupported-input` or `execution-error` with a `reason` for a person. Add a `code` when callers need to branch on the cause.

## Declare a node before its code

`defineNode.contract({...})` declares a node's ID, version, ports, and each algorithm's version and settings. Call the contract's `implement` with one `run` function per algorithm to get a runnable definition. `compileFlow` accepts a registry of contracts, so an editor can list and validate nodes before the services they need exist.

## Cancel and observe a run

- Starting a new run supersedes the active one without waiting for its algorithms to stop. `await runner.cancel()` resolves once every started run has stopped. Wait for it when the next step needs the previous work to have released its resources.
- A run that stops early, cancelled or failed, reports its unfinished nodes as `cancelled`.
- An exception thrown by `onUpdate` does not fail the run. Pass `onUpdateError` to receive it. Without a handler it is rethrown outside the run.
- To derive your own result type from each snapshot, use `createProjectedFlowRunner` and supply a projection. It receives the snapshot, the compiled nodes and their artifacts. If it throws, the run rejects after its active jobs stop.
