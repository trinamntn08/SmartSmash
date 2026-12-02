import { describe, expect, it } from 'vitest';
import { createFlowRunner, createNodeFactory, noSettings, type FlowGraph, type FlowOutcome } from '../../src/flow';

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
  const runner = createFlowRunner(new Map([source, detector, summary].map((node) => [node.id, node])),
    { source: 'recording' }, {}, { streaming: true, inspection: true });
  return { runner, consumed, finish };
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
});
