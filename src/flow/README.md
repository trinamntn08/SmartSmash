# Flow

Copy this directory into a TypeScript ESM project to use the graph engine or the badminton pipeline. It has no runtime package dependencies. Compile with a modern TypeScript target, such as ES2024 with NodeNext module resolution. The runner uses Web Crypto, a monotonic clock, structured cloning and abort signals, available in Node 24 and modern browsers on a secure origin.

## Run a graph

Import `createNodeFactory`, `compileFlow` and `createFlowRunner` from [index.ts](index.ts).

1. Define a map of versioned schema names to payload types and a context type. Call `createNodeFactory<Ports, Context>()` once. The returned function checks each algorithm against the input and output types of its declared ports.
2. Register definitions in a map keyed by contract ID. A version-1 graph specifies node IDs, versioned contracts and algorithms, parameters, and edges between named ports. Call `compileFlow(graph, registry)` to check a saved graph before running it.
3. Create a runner with the registry, context, provenance and optional settings. Set `context.source` to a stable, JSON-serializable input identity. Include settings that change results in the node parameters or provenance so cache keys change with them. Use compact JSON-compatible outputs when caching.
4. Call `runner.run(graph, onUpdate)`. Its promise resolves to the final snapshot. Enable `inspection: true` to include node artifacts and timings. Starting a new run supersedes the active run. Call `runner.dispose()` to release its cache when the session closes.

## Run badminton analysis

The [badminton entry point](badminton/index.ts) exports the near-side and full presets, stage catalog, evidence types and replay projection. Implement [BadmintonStageHost](badminton/host.ts) for one recording, call `createStageRegistry(() => host)`, then pass the registry, recording context and provenance to the badminton entry point's `createFlowRunner`. The stage implementations call the host for media and inference.

For progressive automatic replay, use [badminton/automatic.ts](badminton/automatic.ts). Supply an `AutomaticReplayHost` and an update callback to `automaticReplayStages`, register those definitions, and run the `automaticReplay` preset. The consumer owns the recording, models and worker lifetimes.
