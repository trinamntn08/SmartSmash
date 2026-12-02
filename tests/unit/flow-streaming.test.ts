import { describe, expect, it, vi } from 'vitest';
import { createFlowRunner, createNodeFactory, noSettings, type FlowGraph, type FlowOutcome, type RunSnapshot } from '../../src/flow';

type Samples = readonly number[];
const define = createNodeFactory<{ samples: Samples }, { source: string }>();
const graph: FlowGraph = {
  schemaVersion: 1, id: 'samples',
  nodes: ['source', 'detector', 'summary'].map((id) => ({
    id, contract: { id, version: 1 }, algorithm: { id: 'run', version: 1 }, params: {},
  })),
  edges: [['source', 'detector'], ['detector', 'summary']].map(([from, to]) => ({
    from: { node: from, port: 'samples' }, to: { node: to, port: 'samples' },
  })),
};
const contract = { version: 1, settings: noSettings };
const port = { port: 'samples', schema: 'samples' } as const;
const input = { samples: { schema: 'samples' } } as const;

function fixture() {
  const consumed = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<FlowOutcome<Samples>>();
  const source = define({
    id: 'source', version: 1, inputs: {}, output: port, algorithms: {
      run: { ...contract, async run(_inputs, _params, { publishPartial, signal }) {
        publishPartial?.([1]);
        signal.addEventListener('abort', () => finish.reject(signal.reason), { once: true });
        return finish.promise;
      } },
    },
  });
  const detector = define({
    id: 'detector', version: 1, inputs: input, output: port, algorithms: {
      run: { ...contract, streamInput: 'samples', async run({ samples }, _params, { inputUpdates, publishPartial }) {
        let rows = samples;
        if (inputUpdates) for await (const prefix of inputUpdates('samples')) {
          rows = prefix;
          publishPartial?.(rows.map((n) => 2 * n));
          consumed.resolve();
        }
        return { status: 'ok', value: rows.map((n) => 2 * n) };
      } },
    },
  });
  const summary = define({ id: 'summary', version: 1, inputs: input, output: port, algorithms: {
    run: { ...contract, run: ({ samples }) => ({ status: 'ok', value: samples }) },
  } });
  const registry = new Map([source, detector, summary].map((node) => [node.id, node]));
  const runner = createFlowRunner(registry,
    { source: 'recording' }, {}, { streaming: true, inspection: true });
  return { runner, consumed, finish, registry };
}

function trackingFixture() {
  const { registry, finish } = fixture();
  let pulse = () => {};
  const tracker = define.contract({
    id: 'tracker', version: 1, inputs: input, output: port, algorithms: { run: contract },
  }).implement({
    async run({ samples }, _params, { inputUpdates, publishPartial, onProgress }) {
      pulse = () => onProgress(1, 1);
      let result = samples;
      if (inputUpdates) for await (const rows of inputUpdates('samples')) {
        result = rows;
        publishPartial?.(rows);
      }
      return { status: 'ok', value: result };
    },
  }, { streamInput: 'samples', lightweight: true });
  const preview = vi.fn(({ tracks }: { tracks: Samples | undefined }) => tracks);
  const settle = vi.fn(({ tracks }: { tracks: Samples | undefined }) => ({ status: 'ok' as const, value: tracks ?? [] }));
  const replay = define.contract({
    id: 'replay', version: 1, inputs: { tracks: { schema: 'samples', optional: true } }, output: port, algorithms: { run: contract },
  }).implement({ run: settle }, { preview });
  registry.set(tracker.id, tracker);
  registry.set(replay.id, replay);
  const node = (id: string, type = id) => ({ id, contract: { id: type, version: 1 }, algorithm: { id: 'run', version: 1 }, params: {} });
  const wire = (from: string, to: string, inputPort = 'samples') =>
    ({ from: { node: from, port: 'samples' }, to: { node: to, port: inputPort } });
  const chain = { ...graph, nodes: [node('source'), node('detector'), node('tracker'), node('replay'), node('other', 'detector')],
    edges: [wire('source', 'detector'), wire('detector', 'tracker'), wire('tracker', 'replay', 'tracks'), wire('source', 'other')] };
  const runner = createFlowRunner(registry, { source: 'recording' }, {}, { streaming: true, inspection: true });
  const snapshots: RunSnapshot<{ samples: Samples }, string>[] = [];
  const run = () => runner.run(chain, (state) => snapshots.push(state));
  const live = () => snapshots.some(({ artifacts }) => artifacts?.some(({ nodeId }) => nodeId === 'replay'));
  return { runner, snapshots, preview, settle, finish, run, live, pulse: () => pulse() };
}

describe('streaming a required graph input', () => {
  it('overlaps only the wired consumer and publishes early values without unblocking batch jobs', async () => {
    const { runner, consumed, finish } = fixture();
    let sawLive = false;
    const result = runner.run(graph, ({ nodes, artifacts }) => {
      if (nodes[0].status === 'running' && nodes[1].status === 'running' && artifacts?.some(({ nodeId }) => nodeId === 'detector')) {
        expect(nodes[2].status).toBe('waiting');
        sawLive = true;
      }
    });
    await consumed.promise;
    expect(sawLive).toBe(true);
    finish.resolve({ status: 'ok', value: [1, 2] });
    const run = await result;
    expect(run.nodes[1].startedMs).toBeLessThan(run.nodes[0].finishedMs!);
    expect(run.artifacts?.at(-1)?.outcome).toEqual({ status: 'ok', value: [2, 4] });
    expect((await runner.run(graph, () => {})).nodes.map(({ status }) => status)).toEqual(['reused', 'reused', 'reused']);
  });

  it('blocks the consumer when a producer fails after publishing evidence', async () => {
    const { runner, consumed, finish } = fixture();
    let leakedPrefix = false;
    const result = runner.run(graph, ({ nodes, artifacts }) => {
      if (nodes[0].status === 'failed' && artifacts?.some(({ nodeId, outcome }) => nodeId === 'detector' && outcome.status === 'ok')) {
        leakedPrefix = true;
      }
    });
    await consumed.promise;
    finish.resolve({ status: 'execution-error', reason: 'decoder lost' });
    const run = await result;
    expect(leakedPrefix).toBe(false);
    expect(run.nodes.map(({ status }) => status)).toEqual(['failed', 'blocked', 'blocked']);
    expect(run.nodes[1].reason).toContain('decoder lost');
    expect(run.artifacts?.some(({ outcome }) => outcome.status === 'ok')).toBe(false);
  });

  it('wakes waiting consumers and drops unfinished artifacts when cancelled', async () => {
    const { runner, consumed } = fixture();
    const result = runner.run(graph, () => {});
    await consumed.promise;
    await runner.cancel();
    const run = await result;
    expect(run.nodes.map(({ status }) => status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    expect(run.artifacts).toEqual([]);
  });

  it('updates tracking and pure replay while both media stages run, leaving a second heavyweight detector queued', async () => {
    const { run, live, finish, snapshots, pulse, preview, settle } = trackingFixture();
    const result = run();
    try {
      await expect.poll(live).toBe(true);
      expect(snapshots.at(-1)?.nodes.map(({ status }) => status)).toEqual(['running', 'running', 'running', 'running', 'waiting']);
      const count = preview.mock.calls.length;
      pulse();
      expect(preview).toHaveBeenCalledTimes(count);
      expect(settle).not.toHaveBeenCalled();
    } finally { finish.resolve({ status: 'ok', value: [1, 2] }); }
    const final = await result;
    expect(final.artifacts?.find(({ nodeId }) => nodeId === 'replay')?.outcome).toEqual({ status: 'ok', value: [2, 4] });
    expect(final.nodes[3].startedMs).toBeLessThan(final.nodes[0].finishedMs!);
    expect(settle).toHaveBeenCalledTimes(1);
    preview.mockClear();
    snapshots.length = 0;
    expect((await run()).nodes.every(({ status, startedMs }) => status === 'reused' && startedMs === undefined)).toBe(true);
    expect(snapshots.every(({ nodes }) => nodes[3].status !== 'running')).toBe(true);
    expect(preview).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it('retracts a whole speculative chain on producer failure before finalizing its optional replay input', async () => {
    const { run, live, finish, snapshots } = trackingFixture();
    const result = run();
    try { await expect.poll(live).toBe(true); }
    finally { finish.resolve({ status: 'execution-error', reason: 'decoder lost' }); }
    const final = await result;
    expect(final.nodes.map(({ status }) => status)).toEqual(['failed', 'blocked', 'blocked', 'complete', 'blocked']);
    for (const snapshot of snapshots.filter(({ nodes }) => nodes[0].status === 'failed')) {
      for (const artifact of snapshot.artifacts ?? []) {
        if (['detector', 'tracker', 'replay'].includes(artifact.nodeId) && artifact.outcome.status === 'ok') {
          expect(artifact.outcome.value).toEqual([]);
        }
      }
    }
  });

  it('removes partial tracking and replay from the cancelled run', async () => {
    const { runner, run, live } = trackingFixture();
    const result = run();
    try { await expect.poll(live).toBe(true); } finally { await runner.cancel(); }
    const final = await result;
    expect(final.nodes.every(({ status }) => status === 'cancelled')).toBe(true);
    expect(final.artifacts).toEqual([]);
  });
});
