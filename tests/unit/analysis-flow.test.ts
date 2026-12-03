import { describe, expect, it, vi } from 'vitest';
import type { FlowGraph, FlowRun, FlowSource } from '../../src/analysis/badminton';
import { defineNode } from '../../src/analysis/badminton';
import { numberSettings } from '../../src/flow';
import { createBadmintonRunner } from '../../src/analysis/badminton';
import { compileFlow } from '../../src/flow';
import { replayOutputStage } from '../../src/analysis/badminton/stages/replay';

const source: FlowSource = {
  sourceSha256: 'a'.repeat(64), trackId: 1, byteLength: 100, framingId: 'framing', codec: 'avc1.640028',
  width: 320, height: 240, playbackOffsetUs: 33_333, timeBase: { numerator: 1, denominator: 30 },
};

function fixture() {
  const record = vi.fn(() => ({ status: 'ok', value: source } as const));
  const first = vi.fn(() => ({ status: 'ok', value: source } as const));
  const second = vi.fn(() => ({ status: 'ok', value: source } as const));
  const replay = vi.fn(() => ({ status: 'ok', value: source } as const));
  const noParams = numberSettings();
  const definitions = [
    defineNode({ id: 'record', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { default: { version: 1, settings: noParams, run: record } } }),
    defineNode({ id: 'analysis', version: 1, inputs: { source: { schema: 'recording@1' } },
      output: { port: 'source', schema: 'recording@1' }, algorithms: {
        first: { version: 1, settings: noParams, run: first }, second: { version: 1, settings: noParams, run: second },
        empty: { version: 1, settings: noParams, run: () => ({ status: 'insufficient-evidence', reason: 'occluded' }) },
        fail: { version: 1, settings: noParams, run: () => { throw new Error('inference failed'); } },
      } }),
    defineNode({ id: 'replay', version: 1, inputs: { source: { schema: 'recording@1', optional: true } },
      output: { port: 'source', schema: 'recording@1' }, algorithms: { default: { version: 1, settings: noParams, run: replay } } }),
  ];
  const registry = new Map(definitions.map((node) => [node.id, node]));
  const graph: FlowGraph = {
    schemaVersion: 1, id: 'fixture', nodes: [
      { id: 'source', contract: { id: 'record', version: 1 }, algorithm: { id: 'default', version: 1 }, params: {} },
      { id: 'middle', contract: { id: 'analysis', version: 1 }, algorithm: { id: 'first', version: 1 }, params: {} },
      { id: 'last', contract: { id: 'replay', version: 1 }, algorithm: { id: 'default', version: 1 }, params: {} },
    ], edges: [
      { from: { node: 'source', port: 'source' }, to: { node: 'middle', port: 'source' } },
      { from: { node: 'middle', port: 'source' }, to: { node: 'last', port: 'source' } },
    ],
  };
  const useVariant = (id: string): FlowGraph => ({ ...graph, nodes: graph.nodes.map((node) => node.id === 'middle'
    ? { ...node, algorithm: { id, version: 1 } } : node) });
  return { registry, graph, useVariant, record, first, second, replay };
}

describe('analysis flow validation', () => {
  it('previews the wired detector and removes its provisional replay evidence on failure', async () => {
    const settings = numberSettings();
    const record = defineNode({ id: 'record', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' },
      algorithms: { default: { version: 1, settings, run: () => ({ status: 'ok', value: source }) } } });
    const sample = (timeUs: number) => ({
      timeUs, frameId: String(timeUs), offset: null, cutBefore: false, boxes: [], players: [],
    });
    const finish = Promise.withResolvers<void>();
    const detectors = defineNode({
      id: 'detector', version: 1, inputs: {}, output: { port: 'boxes', schema: 'player-detections@1' }, algorithms: {
        comparison: { version: 1, settings, run: () => ({ status: 'ok', value: [sample(999)] }) },
        selected: { version: 1, settings, async run(_inputs, _params, { publishPartial }) {
          publishPartial?.([sample(100)]);
          await finish.promise;
          return { status: 'execution-error', reason: 'decoder lost' };
        } },
      },
    });
    const step = (id: string, contract: string, algorithm: string) => ({
      id, contract: { id: contract, version: 1 }, algorithm: { id: algorithm, version: 1 }, params: {},
    });
    const graph = {
      id: 'live-replay', schemaVersion: 1 as const,
      nodes: [step('source', 'record', 'default'), step('comparison', 'detector', 'comparison'),
        step('people', 'detector', 'selected'), step('replay', 'replay.output', 'near-side-overlays')],
      edges: [
        { from: { node: 'source', port: 'source' }, to: { node: 'replay', port: 'source' } },
        { from: { node: 'people', port: 'boxes' }, to: { node: 'replay', port: 'detections' } },
      ],
    };
    const registry = new Map([record, detectors, replayOutputStage].map((node) => [node.id, node]));
    const runner = createBadmintonRunner(registry, { source, frames: [] }, {}, { streaming: true, inspection: true });
    const snapshots: FlowRun[] = [];
    const run = runner.run(graph, (snapshot) => snapshots.push(snapshot));
    try {
      await expect.poll(() => snapshots.some(({ nodes, replay }) =>
        nodes.find(({ id }) => id === 'replay')?.status === 'running' && replay?.sampledThroughUs === 100)).toBe(true);
    } finally { finish.resolve(); }
    const final = await run;
    expect(snapshots.some(({ replay }) => replay?.sampledThroughUs === 999)).toBe(false);
    expect(snapshots.some(({ nodes, replay }) => nodes.find(({ id }) => id === 'people')?.status === 'failed'
      && replay?.sampledThroughUs === 100)).toBe(false);
    expect(final.replay).toEqual({ hasCourt: false, sampledThroughUs: null, trackedThroughUs: null });
    expect(final.nodes.find(({ id }) => id === 'replay')?.status).toBe('complete');
  });

  it('finds unknown algorithms, missing ports, conflicts and cycles', () => {
    const { registry, graph, useVariant } = fixture();
    expect(compileFlow(graph, registry)).toMatchObject({ ok: true });
    expect(compileFlow(useVariant('missing'), registry)).toMatchObject({ ok: false,
      diagnostics: ['middle: unsupported algorithm missing@1.'] });
    expect(compileFlow({ ...graph, edges: graph.edges.slice(1) }, registry)).toMatchObject({ ok: false,
      diagnostics: ['Missing required input middle.source.'] });
    expect(compileFlow({ ...graph, edges: [...graph.edges, graph.edges[0]] }, registry)).toMatchObject({ ok: false,
      diagnostics: ['Multiple producers for middle.source.'] });
    expect(compileFlow({ ...graph, edges: [{ ...graph.edges[0], from: { node: 'last', port: 'source' } }, graph.edges[1]] },
      registry)).toMatchObject({ ok: false, diagnostics: ['Workflow connections form a cycle through middle, last.'] });
  });

  it('rejects invalid numbers and out-of-contract parameters', () => {
    const settings = numberSettings({ limit: { defaultValue: 3, min: 1, max: 5, integer: true } });
    expect(settings({})).toEqual({ limit: 3 });
    expect(() => settings({ limit: NaN })).toThrow(/integer/);
    expect(() => settings({ limit: 2.5 })).toThrow(/integer/);
    expect(() => settings({ typo: 4 })).toThrow(/Unknown parameter/);
  });
});

describe('analysis flow execution', () => {
  it('keeps independent development nodes serial unless concurrency is requested', async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const second = vi.fn(() => ({ status: 'ok', value: source } as const));
    const work = defineNode({ id: 'work', version: 1, inputs: {}, output: { port: 'source', schema: 'recording@1' }, algorithms: {
      first: { version: 1, settings: numberSettings(), async run() {
        entered.resolve();
        await release.promise;
        return { status: 'ok', value: source };
      } },
      second: { version: 1, settings: numberSettings(), run: second },
    } });
    const graph: FlowGraph = { id: 'independent', schemaVersion: 1, edges: [], nodes: ['first', 'second'].map((id) => ({
      id, contract: { id: 'work', version: 1 }, algorithm: { id, version: 1 }, params: {},
    })) };
    const runner = createBadmintonRunner(new Map([[work.id, work]]), { source, frames: [] }, {}, { inspection: true });
    const result = runner.run(graph, () => {});
    await entered.promise;
    try { expect(second).not.toHaveBeenCalled(); }
    finally { release.resolve(); }
    const run = await result;
    expect(run.phase).toBe('complete');
    const [first, queued] = run.nodes;
    expect(queued.readyMs).toBe(first.readyMs);
    expect(queued.startedMs).toBeGreaterThanOrEqual(first.finishedMs!);
    expect(run.elapsedMs).toBeGreaterThanOrEqual(queued.finishedMs!);
    expect(second).toHaveBeenCalledOnce();

    const cached = await runner.run(graph, () => {});
    expect(cached.nodes.every((node) =>
      node.status === 'reused' && node.readyMs !== undefined && node.startedMs === undefined && node.finishedMs !== undefined,
    )).toBe(true);
  });

  it('reuses unchanged upstream work and invalidates exactly the variant and consumers', async () => {
    const { registry, graph, useVariant, record, first, second, replay } = fixture();
    const runner = createBadmintonRunner(registry, { source, frames: [] }, {});
    const a = await runner.run(graph, () => {});
    const b = await runner.run(useVariant('second'), () => {});
    const repeat = await runner.run(graph, () => {});
    expect(a.nodes.map(({ status }) => status)).toEqual(['complete', 'complete', 'complete']);
    expect(b.nodes.map(({ status }) => status)).toEqual(['reused', 'complete', 'complete']);
    expect(repeat.nodes.map(({ status }) => status)).toEqual(['reused', 'reused', 'reused']);
    expect(record).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(replay).toHaveBeenCalledTimes(2);
  });

  it('runs optional consumers while blocking required consumers with unavailable inputs', async () => {
    const { registry, graph, useVariant } = fixture();
    const optional = graph.nodes[2];
    const dependent = { ...graph.nodes[1], id: 'required' };
    const runner = createBadmintonRunner(registry, { source, frames: [] }, {}, { inspection: true });
    const missing = await runner.run({ ...useVariant('empty'), nodes: [...useVariant('empty').nodes, dependent],
      edges: [...graph.edges, { ...graph.edges[1], to: { node: dependent.id, port: 'source' } }] }, () => {});
    expect(missing.phase).toBe('complete');
    expect(missing.nodes.find(({ id }) => id === optional.id)?.status).toBe('complete');
    const blocked = missing.nodes.find(({ id }) => id === dependent.id)!;
    expect(blocked).toMatchObject({ status: 'blocked', reason: expect.stringContaining('occluded') });
    expect(blocked.startedMs).toBeUndefined();
    expect(blocked.readyMs).toBeGreaterThanOrEqual(missing.nodes[1].finishedMs!);
    expect(missing.artifacts?.find(({ nodeId }) => nodeId === dependent.id)?.outcome.status).toBe('blocked');
    const failed = await runner.run(useVariant('fail'), () => {});
    expect(failed.phase).toBe('failed');
    expect(failed.nodes.at(-1)?.status).toBe('complete');
    expect(failed.artifacts?.map(({ nodeId, outcome }) => [nodeId, outcome.status]))
      .toEqual([['source', 'ok'], ['middle', 'execution-error'], ['last', 'ok']]);
    const retried = await runner.run(useVariant('fail'), () => {});
    expect(retried.nodes[1].status).toBe('failed');
  });

  it('drops progress and artifacts from a superseded run', async () => {
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const { registry, graph, useVariant } = fixture();
    const record = registry.get('analysis')!;
    const algorithms = new Map(record.algorithms);
    algorithms.set('slow', { version: 1, settings: numberSettings(), async run(_input, _params, context) {
      entered();
      await waiting;
      context.onProgress(1, 1);
      return { status: 'ok', value: source };
    } });
    registry.set('analysis', { ...record, algorithms });
    const runner = createBadmintonRunner(registry, { source, frames: [] }, {}, { inspection: true });
    const updates: FlowRun[] = [];
    const prior = runner.run(useVariant('slow'), (snapshot) => updates.push(snapshot));
    await started;
    const present = await runner.run(graph, (snapshot) => updates.push(snapshot));
    const count = updates.length;
    release();
    const cancelled = await prior;
    expect(cancelled.phase).toBe('cancelled');
    expect(cancelled.nodes[1]).toMatchObject({ status: 'cancelled', startedMs: expect.any(Number), finishedMs: expect.any(Number) });
    expect(cancelled.nodes[2]).toMatchObject({ status: 'cancelled', finishedMs: expect.any(Number) });
    expect(cancelled.nodes[2].startedMs).toBeUndefined();
    expect(cancelled.artifacts?.map(({ nodeId }) => nodeId)).toEqual(['source']);
    expect(updates).toHaveLength(count);
    expect(updates.at(-1)).toBe(present);
  });

  it('uses the producer connected to replay when multiple instances emit the same artifact', async () => {
    const settings = numberSettings();
    const net = defineNode({ id: 'net', version: 1, inputs: {}, output: { port: 'net', schema: 'net-evidence@1' }, algorithms: {
      observed: { version: 1, settings, run: () => ({ status: 'ok', value: {
        kind: 'observed', floorYM: 6.7, points: [{ x: 1, y: 1 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }],
      } }) },
      estimated: { version: 1, settings, run: () => ({ status: 'ok', value: {
        kind: 'estimated', floorYM: null, points: [{ x: 1, y: 1 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }],
      } }) },
    } });
    const replay = defineNode({ id: 'output', version: 1, inputs: { net: { schema: 'net-evidence@1', optional: true } },
      output: { port: 'replay', schema: 'replay@1' }, algorithms: { default: { version: 1, settings,
        run: () => ({ status: 'ok', value: { hasCourt: true, sampledThroughUs: null, trackedThroughUs: null } }),
      } } });
    const graph: FlowGraph = { id: 'net-comparison', schemaVersion: 1, nodes: [
      { id: 'observed', contract: { id: 'net', version: 1 }, algorithm: { id: 'observed', version: 1 }, params: {} },
      { id: 'estimated', contract: { id: 'net', version: 1 }, algorithm: { id: 'estimated', version: 1 }, params: {} },
      { id: 'replay', contract: { id: 'output', version: 1 }, algorithm: { id: 'default', version: 1 }, params: {} },
    ], edges: [{ from: { node: 'observed', port: 'net' }, to: { node: 'replay', port: 'net' } }] };
    const registry = new Map([[net.id, net], [replay.id, replay]]);
    const runner = createBadmintonRunner(registry, { source, frames: [] }, {}, { inspection: true });
    const run = await runner.run(graph, () => {});
    expect(run.net?.kind).toBe('observed');
    expect(run.artifacts?.filter(({ schema }) => schema === 'net-evidence@1')).toMatchObject([
      { nodeId: 'observed', port: 'net', outcome: { status: 'ok', value: { kind: 'observed' } } },
      { nodeId: 'estimated', port: 'net', outcome: { status: 'ok', value: { kind: 'estimated' } } },
    ]);
    expect((await runner.run({ ...graph, edges: [] }, () => {})).net).toBeUndefined();
    const legacy = await createBadmintonRunner(registry, { source, frames: [] }, {}).run(graph, () => {});
    expect(legacy.artifacts).toBeUndefined();
    expect(legacy.elapsedMs).toBeUndefined();
  });
});
