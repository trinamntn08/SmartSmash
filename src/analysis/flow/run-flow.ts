import type {
  FlowContext, FlowGraph, FlowNodeArtifact, FlowNodeReport, FlowParameters, FlowPortValues, FlowRun, FlowSchema,
} from './contracts';
import type { NodeDefinition } from './registry';
import { compileFlow, readFlowGraph, type CompiledNode } from './validate-flow';

type Value = FlowPortValues[FlowSchema];
type Artifact = Omit<FlowNodeArtifact, 'nodeId' | 'port'>;

interface CacheEntry {
  readonly artifact: Artifact;
  readonly size: number;
}

const cacheByteLimit = 12 * 1024 * 1024;
const cacheEntryLimit = 48;
const progressIntervalMs = 100;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function digest(value: unknown): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function createFlowRunner(
  registry: ReadonlyMap<string, NodeDefinition>,
  context: Omit<FlowContext, 'signal' | 'onProgress'>,
  provenance: FlowParameters,
  { concurrency = 1, cacheResults = true, inspection = false }:
    { readonly concurrency?: 1 | 2; readonly cacheResults?: boolean; readonly inspection?: boolean } = {},
) {
  const scope = digest([context.source, provenance]);
  const cache = new Map<string, CacheEntry>();
  let bytes = 0;
  let active: AbortController | undefined;
  let disposed = false;

  function remember(artifact: Artifact) {
    if (!cacheResults) return;
    const size = JSON.stringify(artifact.outcome).length * 2;
    if (size > cacheByteLimit) return;
    const prior = cache.get(artifact.key);
    if (prior) {
      bytes -= prior.size;
      cache.delete(artifact.key);
    }
    cache.set(artifact.key, { artifact, size });
    bytes += size;
    while (bytes > cacheByteLimit || cache.size > cacheEntryLimit) {
      const key = cache.keys().next().value!;
      bytes -= cache.get(key)!.size;
      cache.delete(key);
    }
  }

  function recall(key: string) {
    const entry = cache.get(key);
    if (!entry) return undefined;
    cache.delete(key);
    cache.set(key, entry);
    return entry.artifact;
  }

  async function run(input: FlowGraph, update: (snapshot: FlowRun) => void): Promise<FlowRun> {
    if (disposed) throw new Error('This recording session has closed.');
    active?.abort();
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const origin = performance.now();
    const elapsed = () => performance.now() - origin;
    let cancelledAt: number | undefined;
    if (inspection) signal.addEventListener('abort', () => { cancelledAt = elapsed(); }, { once: true });
    const reports = new Map<string, FlowNodeReport>();
    const artifacts = new Map<string, Artifact>();
    const plan = compileFlow(input, registry);
    const graph = plan.ok ? readFlowGraph(input) : input;
    const base = { schemaVersion: 1 as const, id: crypto.randomUUID(), graph, source: context.source, provenance };
    const compiled = new Map(plan.ok ? plan.order.map((entry) => [entry.node.id, entry]) : []);
    const replay = plan.ok ? plan.graph.nodes.map(({ id }) => compiled.get(id))
      .find((entry) => entry?.definition.output.schema === 'replay@1') : undefined;
    const samplingId = replay && compiled.get(replay.producers.get('detections') ?? replay.producers.get('shuttleCandidates') ?? '')
      ?.producers.get('frames');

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

    function snapshot(phase: FlowRun['phase'], diagnostics?: readonly string[]): FlowRun {
      const values = new Map<FlowSchema, Artifact>();
      for (const artifact of artifacts.values()) {
        if (!values.has(artifact.schema) || artifact.outcome.status === 'ok') values.set(artifact.schema, artifact);
      }
      function selected(schema: FlowSchema, port?: string) {
        if (replay && port) {
          const producer = replay.producers.get(port);
          return producer === undefined ? undefined : artifacts.get(producer);
        }
        return values.get(schema);
      }
      function value<K extends FlowSchema>(schema: K, port?: string): FlowPortValues[K] | undefined {
        const result = selected(schema, port)?.outcome;
        return result?.status === 'ok' ? result.value as FlowPortValues[K] : undefined;
      }
      const courtFailure = selected('court-fit@1', 'court')?.outcome;
      const tracking = value('player-tracks@1', 'tracks');
      const selectedSampling = samplingId === undefined ? undefined : artifacts.get(samplingId)?.outcome;
      const selectedReplay = replay ? artifacts.get(replay.node.id)?.outcome : undefined;
      return {
        ...base, phase, diagnostics, nodes: [...reports.values()],
        ...(inspection && {
          elapsedMs: elapsed(),
          artifacts: [...artifacts].map(([nodeId, artifact]) => ({
            ...artifact, nodeId, port: compiled.get(nodeId)!.definition.output.port,
          })),
        }),
        resolvedGraph: plan.ok ? plan.graph : undefined,
        framePlan: selectedSampling?.status === 'ok' ? selectedSampling.value as FlowPortValues['frame-plan@1'] : value('frame-plan@1'),
        court: value('court-fit@1', 'court') ?? (courtFailure?.status === 'insufficient-evidence' ? {
          status: 'unavailable', reason: courtFailure.reason === 'ambiguous-court' ? 'ambiguous-court' : 'insufficient-evidence',
        } : undefined),
        detections: value('player-detections@1', 'detections'),
        players: tracking?.result,
        trackFrames: tracking?.sourceFrames,
        alignment: value('frame-evidence@1', 'alignment'),
        replay: selectedReplay?.status === 'ok' ? selectedReplay.value as FlowPortValues['replay@1'] : undefined,
        net: value('net-evidence@1', 'net'),
        shuttleCandidates: value('shuttle-candidates@1', 'shuttleCandidates'),
        shuttleTracks: value('shuttle-tracks@1', 'shuttleTracks'),
        contacts: value('contact-events@1', 'contacts'),
        rallies: value('rally-intervals@1', 'rallies'),
      };
    }

    function publish(state: FlowRun) {
      if (active === controller && !disposed) update(state);
      return state;
    }

    async function execute({ node, definition, algorithm, producers }: CompiledNode, sourceKey: string) {
      signal.throwIfAborted();
      const values: Record<string, Value | undefined> = Object.create(null);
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
      const key = await digest([sourceKey, node.contract, definition.output.schema, node.algorithm, node.params, inputKeys]);
      signal.throwIfAborted();
      const readyMs = reports.get(node.id)?.readyMs;
      const report = { id: node.id, artifactKey: key, inputKeys, ...(inspection && { readyMs }) };
      let artifact = blocked ? undefined : recall(key);
      const reused = artifact !== undefined;
      const start = performance.now();
      let invocation: { startedMs?: number; finishedMs?: number } = {};
      if (!artifact) {
        let outcome: Artifact['outcome'];
        if (blocked) {
          outcome = { status: 'blocked', reason: blocked };
        } else {
          if (inspection) invocation = { startedMs: elapsed() };
          reports.set(node.id, { ...report, ...invocation, status: 'running' });
          publish(snapshot('running'));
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
                publish(snapshot('running'));
              },
            });
          } catch (error) {
            outcome = { status: 'execution-error', reason: error instanceof Error ? error.message : 'Analysis could not finish.' };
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
      artifacts.set(node.id, artifact);
      const status = outcome.status === 'execution-error' ? 'failed' : outcome.status === 'blocked' ? 'blocked'
        : reused ? 'reused' : outcome.status === 'ok' ? 'complete' : 'unavailable';
      reports.set(node.id, {
        ...report, ...invocation, status, timingMs: performance.now() - start,
        ...(inspection && { finishedMs: invocation.finishedMs ?? elapsed() }),
        outcome: outcome.status === 'blocked' ? undefined : outcome.status,
        reason: outcome.status === 'ok' ? undefined : outcome.reason,
      });
      markReady();
      publish(snapshot('running'));
    }

    const jobs = new Map<string, Promise<string>>();
    try {
      if (!plan.ok) return publish(snapshot('failed', plan.diagnostics));
      for (const { id } of plan.graph.nodes) reports.set(id, { id, status: 'waiting' });
      markReady();
      publish(snapshot('running'));
      const sourceKey = await scope;
      const pending = new Set(plan.order);
      while (pending.size || jobs.size) {
        signal.throwIfAborted();
        for (const step of pending) {
          if (jobs.size >= concurrency) break;
          if ([...step.producers.values()].some((producer) => !artifacts.has(producer))) continue;
          pending.delete(step);
          const { id } = step.node;
          jobs.set(id, execute(step, sourceKey).then(() => id));
        }
        if (!jobs.size) throw new Error('The analysis graph has no ready nodes.');
        jobs.delete(await Promise.race(jobs.values()));
      }
      signal.throwIfAborted();
      return publish(snapshot([...reports.values()].some(({ status }) => status === 'failed') ? 'failed' : 'complete'));
    } catch (error) {
      const cancelled = signal.aborted;
      if (!cancelled) controller.abort(error);
      await Promise.allSettled(jobs.values());
      if (cancelled || inspection) {
        for (const [id, report] of reports) {
          if (report.status === 'waiting' || report.status === 'running') reports.set(id, {
            ...report, status: 'cancelled',
            ...(inspection && { finishedMs: report.finishedMs ?? cancelledAt ?? elapsed() }),
          });
        }
      }
      if (!cancelled) return publish(snapshot('failed', [error instanceof Error ? error.message : 'Analysis could not finish.']));
      return publish(snapshot('cancelled'));
    } finally {
      if (active === controller) active = undefined;
    }
  }

  return {
    run,
    cancel() { active?.abort(); },
    dispose() {
      disposed = true;
      active?.abort();
      cache.clear();
      bytes = 0;
    },
  };
}
