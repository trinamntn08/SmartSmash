import { afterEach, expect, it, vi } from 'vitest';
import { compileFlow, createFlowRunner, createNodeFactory, noSettings, type FlowGraph } from '../../src/flow';

const define = createNodeFactory<{ value: number; label: string }, { source: string }>();
const graph: FlowGraph = {
  id: 'count-double', schemaVersion: 1,
  nodes: ['count', 'double'].map((id) => ({
    id, contract: { id, version: 1 }, algorithm: { id: 'run', version: 1 }, params: {},
  })),
  edges: [{ from: { node: 'count', port: 'value' }, to: { node: 'double', port: 'input' } }],
};
const output = { port: 'value', schema: 'value' } as const;
const double = define({
  id: 'double', version: 1, inputs: { input: { schema: 'value' } }, output,
  algorithms: { run: { version: 1, settings: noSettings, streamInput: 'input',
    run: ({ input }) => ({ status: 'ok', value: 2 * input }) } },
});

// Observe the actual WebAssembly instances created by the public entry points, without replacing engine calls.
function observeRuns() {
  const runs: Record<string, (...args: number[]) => number>[] = [];
  const original = Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype, 'exports')!.get!;
  vi.spyOn(WebAssembly.Instance.prototype, 'exports', 'get').mockImplementation(function (this: WebAssembly.Instance) {
    const wasm = original.call(this);
    if (wasm.sf_version && !runs.includes(wasm)) runs.push(wasm);
    return wasm;
  });
  return runs;
}

afterEach(() => vi.restoreAllMocks());

it('registers typed ports with the Sandbox compiler and rejects an incompatible wire', () => {
  const count = define({
    id: 'count', version: 1, inputs: {}, output: { port: 'value', schema: 'label' },
    algorithms: { run: { version: 1, settings: noSettings, run: () => ({ status: 'ok', value: 'one' }) } },
  });
  const runs = observeRuns();
  const result = compileFlow(graph, new Map([[count.id, count], [double.id, double]]));
  expect(result).toMatchObject({ ok: false, diagnostics: expect.arrayContaining(['Incompatible ports count.value → double.input.']) });
  expect(runs).toHaveLength(1);
  const [engine] = runs;
  expect(engine.sf_version()).toBe(1);
  expect(engine.sf_connect(0, 1, 0, 0)).toBe(0);
  expect(engine.sf_compile()).toBe(0);
  // A matching output would be accepted on this input (the resulting self-cycle still cannot compile).
  expect(engine.sf_connect(1, 1, 0, 0)).toBe(1);
  expect(engine.sf_compile()).toBe(0);
});

it('cancels the old engine instance and ignores stale partial and final results after replacement', async () => {
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let first = true;
  const count = define({
    id: 'count', version: 1, inputs: {}, output,
    algorithms: { run: { version: 1, settings: noSettings, async run(_input, _params, { publishPartial }) {
      if (!first) return { status: 'ok', value: 3 };
      first = false;
      started.resolve();
      await gate.promise;
      publishPartial?.(7);
      return { status: 'ok', value: 8 };
    } } },
  });
  const runs = observeRuns();
  const runner = createFlowRunner(new Map([[count.id, count], [double.id, double]]),
    { source: 'recording' }, {}, { streaming: true, inspection: true });
  const listener = vi.fn();
  const firstRun = runner.run(graph, listener);
  await started.promise;
  listener.mockClear();
  const replacement = await runner.run(graph, () => {});
  gate.resolve();
  expect((await firstRun).phase).toBe('cancelled');
  expect(listener).not.toHaveBeenCalled();
  expect(replacement.artifacts?.at(-1)?.outcome).toEqual({ status: 'ok', value: 6 });
  expect(runs).toHaveLength(2);
  const [old, current] = runs;
  expect([old.sf_state(0), old.sf_state(1), old.sf_partial(0), old.sf_finish(0, 0)]).toEqual([6, 6, 0, 0]);
  expect([current.sf_state(0), current.sf_state(1)]).toEqual([2, 2]);
  const retry = await runner.run(graph, () => {});
  expect(retry.artifacts?.at(-1)?.outcome).toEqual({ status: 'ok', value: 6 });
  expect(retry.nodes.map(node => node.status)).toEqual(['reused', 'reused']);
});

it('starts Double while Count runs and retracts provisional results when Count fails', async () => {
  const runs = observeRuns();
  const gate = Promise.withResolvers<void>();
  let during: number[] | undefined;
  const count = define({
    id: 'count', version: 1, inputs: {}, output,
    algorithms: { run: { version: 1, settings: noSettings, async run(_input, _params, { publishPartial }) {
      publishPartial?.(1);
      await gate.promise;
      return { status: 'execution-error', reason: 'invalid count' };
    } } },
  });
  const consumer = define({
    id: 'double', version: 1, inputs: { input: { schema: 'value' } }, output,
    algorithms: { run: { version: 1, settings: noSettings, streamInput: 'input',
      run({ input }, _params, { publishPartial }) {
        publishPartial?.(input * 2);
        during = runs.flatMap((run) => [run.sf_state(0), run.sf_state(1)]);
        gate.resolve();
        return { status: 'ok', value: input * 2 };
      },
    } },
  });
  const runner = createFlowRunner(new Map([[count.id, count], [consumer.id, consumer]]),
    { source: 'recording' }, {}, { streaming: true, inspection: true });
  const result = await runner.run(graph, () => {});
  expect(result.nodes.map(({ status }) => status)).toEqual(['failed', 'blocked']);
  expect(result.artifacts?.some(({ outcome }) => outcome.status === 'ok')).toBe(false);
  expect(during).toEqual([1, 1]);
  expect([runs[0].sf_state(0), runs[0].sf_state(1)]).toEqual([3, 5]);
});
