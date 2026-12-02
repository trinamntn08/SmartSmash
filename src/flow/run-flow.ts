import { createArtifactCache, estimateJsonBytes } from './artifact-cache.js';
import type { FlowGraph, FlowNodeArtifact, FlowNodeReport, FlowParameters, RunSnapshot, Schema } from './contracts.js';
import { digest } from './digest.js';
import type { NodeDefinition, RegisteredAlgorithm } from './registry.js';
import { compileFlow, type CompiledNode } from './validate-flow.js';

export interface RunnerOptions {
  readonly concurrency?: 1 | 2;
  readonly cacheResults?: boolean;
  readonly inspection?: boolean;
  /**
   * Receives an exception thrown by a run's update callback, so a failing subscriber cannot fail the analysis.
   * Without a handler the exception is rethrown outside the run and surfaces as an uncaught error.
   */
  readonly onUpdateError?: (error: unknown) => void;
}

/** A compiled step whose algorithm can run. */
export type RunnableNode<Ports, Context> = CompiledNode<Ports, RegisteredAlgorithm<Ports, Context>>;

type CachedArtifact<Ports> = Omit<FlowNodeArtifact<Ports>, 'nodeId' | 'port'>;

const progressIntervalMs = 100;

function rethrowLater(error: unknown) {
  queueMicrotask(() => { throw error; });
}

/** Read a step's inputs from the artifacts of the steps connected to it. */
function resolveInputs<Ports, Context>(
  { definition, producers }: RunnableNode<Ports, Context>, artifacts: ReadonlyMap<string, FlowNodeArtifact<Ports>>,
) {
  const values: Record<string, Ports[Schema<Ports>] | undefined> = Object.create(null);
  const inputKeys: Record<string, string> = Object.create(null);
  let blocked: string | undefined;
  for (const [port, spec] of Object.entries(definition.inputs)) {
    const producer = producers.get(port);
    const artifact = producer === undefined ? undefined : artifacts.get(producer);
    values[port] = artifact?.outcome.status === 'ok' ? artifact.outcome.value : undefined;
    inputKeys[port] = artifact ? `${artifact.outcome.status}:${artifact.key}` : 'unbound';
    if (!spec.optional && artifact?.outcome.status !== 'ok') {
      blocked ??= `${port} needs ${producer ?? 'a connection'}${artifact ? ` (${artifact.outcome.reason})` : ''}.`;
    }
  }
  return { values, inputKeys, blocked };
}

export function createFlowRunner<Ports, Context extends { readonly source: unknown }>(
  registry: ReadonlyMap<string, NodeDefinition<Ports, Context>>,
  context: Context, provenance: FlowParameters = {}, options: RunnerOptions = {},
) {
  return createProjectedFlowRunner(registry, context, provenance, options, (snapshot) => snapshot);
}

/**
 * A domain adapter can derive a public result without enabling inspection or copying intermediate values.
 * `project` runs for every published snapshot. An exception it throws rejects the run.
 */
export function createProjectedFlowRunner<Ports, Context extends { readonly source: unknown }, Result>(
  registry: ReadonlyMap<string, NodeDefinition<Ports, Context>>,
  context: Context, provenance: FlowParameters,
  { concurrency = 1, cacheResults = true, inspection = false, onUpdateError = rethrowLater }: RunnerOptions,
  project: (
    snapshot: RunSnapshot<Ports, Context['source']>,
    nodes: ReadonlyMap<string, RunnableNode<Ports, Context>>,
    artifacts: ReadonlyMap<string, FlowNodeArtifact<Ports>>,
  ) => Result,
) {
  const scope = digest([context.source, provenance]);
  const cache = createArtifactCache<CachedArtifact<Ports>>();
  const unsettled = new Set<Promise<void>>();
  let active: AbortController | undefined;
  let disposed = false;

  function remember(artifact: CachedArtifact<Ports>) {
    if (!cacheResults) return;
    const size = estimateJsonBytes(artifact.outcome);
    if (size !== undefined) cache.remember(artifact.key, artifact, size);
  }

  async function runGraph(input: FlowGraph, update: (snapshot: Result) => void, controller: AbortController): Promise<Result> {
    const { signal } = controller;
    const origin = performance.now();
    const elapsed = () => performance.now() - origin;
    let cancelledAt: number | undefined;
    if (inspection) signal.addEventListener('abort', () => { cancelledAt = elapsed(); }, { once: true });
    const reports = new Map<string, FlowNodeReport>();
    const artifacts = new Map<string, FlowNodeArtifact<Ports>>();
    const plan = compileFlow(input, registry);
    const base = { schemaVersion: 1 as const, id: crypto.randomUUID(), graph: plan.parsed ?? input, source: context.source, provenance };
    const compiled = new Map(plan.ok ? plan.order.map((entry) => [entry.node.id, entry]) : []);
    let projectionFailure: { error: unknown } | undefined;

    function markReady() {
      if (!inspection) return;
      const now = elapsed();
      // Record readiness even while all dispatch slots are occupied.
      for (const [id, step] of compiled) {
        const report = reports.get(id);
        if (report?.status === 'waiting' && report.readyMs === undefined
          && [...step.producers.values()].every((producer) => artifacts.has(producer))) {
          reports.set(id, { ...report, readyMs: now });
        }
      }
    }

    function snapshot(phase: RunSnapshot<Ports, Context['source']>['phase'], diagnostics?: readonly string[]): Result {
      return project({
        ...base, phase, diagnostics, nodes: [...reports.values()],
        ...(inspection && {
          elapsedMs: elapsed(),
          artifacts: [...artifacts.values()],
        }),
        resolvedGraph: plan.ok ? plan.graph : undefined,
      }, compiled, artifacts);
    }

    function publish(state: Result) {
      if (active === controller && !disposed) {
        try {
          update(state);
        } catch (error) {
          onUpdateError(error);
        }
      }
      return state;
    }

    function publishRunning() {
      let state: Result;
      try {
        state = snapshot('running');
      } catch (error) {
        // Progress can arrive from a worker callback. Reject the run after its jobs have stopped.
        projectionFailure = { error };
        controller.abort(error);
        return;
      }
      publish(state);
    }

    async function runNode(step: RunnableNode<Ports, Context>, sourceKey: string) {
      const { node, definition, algorithm } = step;
      signal.throwIfAborted();
      const { values, inputKeys, blocked } = resolveInputs(step, artifacts);
      const key = await digest([sourceKey, node.contract, definition.output.schema, node.algorithm, node.params, inputKeys]);
      signal.throwIfAborted();
      const readyMs = reports.get(node.id)?.readyMs;
      const report = { id: node.id, artifactKey: key, inputKeys, ...(inspection && { readyMs }) };
      let artifact = blocked ? undefined : cache.recall(key);
      const reused = artifact !== undefined;
      const start = performance.now();
      let invocation: { startedMs?: number; finishedMs?: number } = {};
      if (!artifact) {
        let outcome: CachedArtifact<Ports>['outcome'];
        if (blocked) {
          outcome = { status: 'blocked', reason: blocked };
        } else {
          if (inspection) invocation = { startedMs: elapsed() };
          reports.set(node.id, { ...report, ...invocation, status: 'running' });
          publishRunning();
          signal.throwIfAborted();
          let lastProgressMs = -Infinity;
          try {
            outcome = await algorithm.run(values, node.params, {
              ...context, signal, onProgress(done, total) {
                const now = performance.now();
                if (signal.aborted || reports.get(node.id)?.status !== 'running'
                  || now - lastProgressMs < progressIntervalMs && done !== total) return;
                lastProgressMs = now;
                reports.set(node.id, { ...report, ...invocation, status: 'running', done, total, timingMs: now - start });
                publishRunning();
              },
            });
          } catch (error) {
            outcome = { status: 'execution-error', reason: error instanceof Error ? error.message : 'Execution could not finish.' };
          }
          if (inspection) {
            invocation = { ...invocation, finishedMs: elapsed() };
            if (signal.aborted) reports.set(node.id, { ...reports.get(node.id)!, ...invocation });
          }
          signal.throwIfAborted();
        }
        artifact = { key, schema: definition.output.schema, outcome };
        if (outcome.status === 'ok' || outcome.status === 'insufficient-evidence') remember(artifact);
      }
      const { outcome } = artifact;
      artifacts.set(node.id, { ...artifact, nodeId: node.id, port: definition.output.port });
      const status = outcome.status === 'execution-error' ? 'failed' : outcome.status === 'blocked' ? 'blocked'
        : reused ? 'reused' : outcome.status === 'ok' ? 'complete' : 'unavailable';
      const code = outcome.status === 'ok' || outcome.status === 'blocked' ? undefined : outcome.code;
      reports.set(node.id, {
        ...report, ...invocation, status, timingMs: performance.now() - start,
        ...(inspection && { finishedMs: invocation.finishedMs ?? elapsed() }),
        outcome: outcome.status === 'blocked' ? undefined : outcome.status,
        reason: outcome.status === 'ok' ? undefined : outcome.reason,
        ...(code !== undefined && { code }),
      });
      markReady();
      publishRunning();
    }

    const jobs = new Map<string, Promise<string>>();
    if (!plan.ok) return publish(snapshot('failed', plan.diagnostics));
    try {
      for (const { id } of plan.graph.nodes) reports.set(id, { id, status: 'waiting' });
      markReady();
      publishRunning();
      const sourceKey = await scope;
      const pending = new Set(plan.order);
      while (pending.size || jobs.size) {
        signal.throwIfAborted();
        for (const step of pending) {
          if (jobs.size >= concurrency) break;
          if ([...step.producers.values()].some((producer) => !artifacts.has(producer))) continue;
          pending.delete(step);
          const { id } = step.node;
          jobs.set(id, runNode(step, sourceKey).then(() => id));
        }
        if (!jobs.size) throw new Error('The analysis graph has no ready nodes.');
        jobs.delete(await Promise.race(jobs.values()));
      }
      signal.throwIfAborted();
    } catch (error) {
      const cancelled = signal.aborted;
      if (!cancelled) controller.abort(error);
      await Promise.allSettled(jobs.values());
      if (projectionFailure) throw projectionFailure.error;
      // A run that stops early leaves no step waiting or running, whether it was cancelled or failed.
      for (const [id, report] of reports) {
        if (report.status === 'waiting' || report.status === 'running') reports.set(id, {
          ...report, status: 'cancelled',
          ...(inspection && { finishedMs: report.finishedMs ?? cancelledAt ?? elapsed() }),
        });
      }
      if (!cancelled) return publish(snapshot('failed', [error instanceof Error ? error.message : 'Execution could not finish.']));
      return publish(snapshot('cancelled'));
    }
    return publish(snapshot([...reports.values()].some(({ status }) => status === 'failed') ? 'failed' : 'complete'));
  }

  /** Starting a run supersedes the active one without waiting for its algorithms to stop. */
  async function run(input: FlowGraph, update: (snapshot: Result) => void): Promise<Result> {
    if (disposed) throw new Error('This flow session has closed.');
    active?.abort();
    const controller = new AbortController();
    active = controller;
    const settled = Promise.withResolvers<void>();
    unsettled.add(settled.promise);
    try {
      return await runGraph(input, update, controller);
    } finally {
      if (active === controller) active = undefined;
      unsettled.delete(settled.promise);
      settled.resolve();
    }
  }

  return {
    run,
    /** Resolves once every run that was started, including superseded ones, has stopped. */
    cancel(): Promise<void> {
      active?.abort();
      return Promise.all(unsettled).then(() => undefined);
    },
    dispose() {
      disposed = true;
      active?.abort();
      cache.clear();
    },
  };
}
