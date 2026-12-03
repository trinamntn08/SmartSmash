import { describe, expect, it, vi } from 'vitest';
import {
  compileFlow, createFlowRunner, createNodeFactory, createProjectedFlowRunner, noSettings, readFlowGraph,
  type FlowGraph, type NodeContract,
} from '../../src/flow';
import { createArtifactCache, estimateJsonBytes } from '../../src/flow/artifact-cache';
import { canonical, digest } from '../../src/flow/digest';

interface Ports { 'number@1': number }
interface Context { readonly source: unknown }
const define = createNodeFactory<Ports, Context>();

const constant = define({
  id: 'constant', version: 1, inputs: {}, output: { port: 'value', schema: 'number@1' },
  algorithms: { seven: { version: 1, settings: noSettings, run: () => ({ status: 'ok', value: 7 }) } },
});
const double = define({
  id: 'double', version: 1, inputs: { input: { schema: 'number@1' } }, output: { port: 'value', schema: 'number@1' },
  algorithms: { default: { version: 1, settings: noSettings, run: ({ input }) => ({ status: 'ok', value: input * 2 }) } },
});
const registry = new Map([[constant.id, constant], [double.id, double]]);

const step = (id: string, contract: string, algorithm = 'default') =>
  ({ id, contract: { id: contract, version: 1 }, algorithm: { id: algorithm, version: 1 }, params: {} });
const wire = (from: string, to: string) => ({ from: { node: from, port: 'value' }, to: { node: to, port: 'input' } });
const chain: FlowGraph = {
  schemaVersion: 1, id: 'chain', nodes: [step('start', 'constant', 'seven'), step('twice', 'double')], edges: [wire('start', 'twice')],
};

describe('reading a graph', () => {
  it('names the limit or field that a graph breaks', () => {
    const nodes = (count: number) => Array.from({ length: count }, (_, index) => step(`n${index}`, 'constant', 'seven'));
    expect(() => readFlowGraph({ ...chain, schemaVersion: 2 })).toThrow('schema version 1');
    expect(() => readFlowGraph({ ...chain, id: 'not valid' })).toThrow('needs an ID');
    expect(() => readFlowGraph({ ...chain, nodes: [] })).toThrow('1 to 64 steps');
    expect(() => readFlowGraph({ ...chain, nodes: nodes(65), edges: [] })).toThrow('1 to 64 steps');
    expect(() => readFlowGraph({ ...chain, edges: Array.from({ length: 257 }, () => wire('start', 'twice')) }))
      .toThrow('at most 256 connections');
    expect(() => readFlowGraph({ ...chain, nodes: [{ ...chain.nodes[0], params: { depth: [[[[[[[[[1]]]]]]]]] } }] }))
      .toThrow('parameter object');
  });

  it('copies only the known fields', () => {
    const graph = readFlowGraph({ ...chain, layout: { x: 1 }, nodes: chain.nodes.map((node) => ({ ...node, position: [0, 0] })) });
    expect(graph).toEqual(chain);
    expect(Object.keys(graph.nodes[0])).toEqual(['id', 'contract', 'algorithm', 'params']);
  });
});

describe('compiling a graph', () => {
  it('names the nodes on a cycle and leaves out the nodes that only depend on it', () => {
    const graph: FlowGraph = { ...chain, nodes: [step('a', 'double'), step('b', 'double'), step('after', 'double')],
      edges: [wire('a', 'b'), wire('b', 'a'), wire('b', 'after')] };
    expect(compileFlow(graph, registry)).toMatchObject({ ok: false, diagnostics: ['Workflow connections form a cycle through a, b.'] });
  });

  it('reports a rejected node once, without a missing input on the nodes it feeds', () => {
    const graph: FlowGraph = { ...chain, nodes: [step('start', 'constant', 'unknown'), step('twice', 'double')] };
    expect(compileFlow(graph, registry)).toMatchObject({ ok: false, diagnostics: ['start: unsupported algorithm unknown@1.'] });
    expect(compileFlow({ ...chain, edges: [wire('ghost', 'twice')] }, registry))
      .toMatchObject({ ok: false, diagnostics: ['Unknown endpoint in ghost → twice.'] });
    expect(compileFlow({ ...chain, edges: [] }, registry)).toMatchObject({ ok: false, diagnostics: ['Missing required input twice.input.'] });
  });

  it('reports two cycles separately and excludes the node connecting them', () => {
    const join = { ...double, id: 'join', inputs: { ...double.inputs, second: double.inputs.input } };
    const graph = { ...chain, nodes: [step('a', 'double'), step('bridge', 'double'), step('b', 'join')],
      edges: [wire('a', 'a'), wire('a', 'bridge'), wire('b', 'b'),
        { from: { node: 'bridge', port: 'value' }, to: { node: 'b', port: 'second' } }] };
    expect(compileFlow(graph, new Map(registry).set(join.id, join))).toMatchObject({
      ok: false, diagnostics: ['Workflow connections form a cycle through a.', 'Workflow connections form a cycle through b.'],
    });
  });

  it('distinguishes dotted node IDs from dotted port names on rejected connections', () => {
    const dotted = { ...double, id: 'dotted', inputs: { 'b.input': double.inputs.input } };
    const graph = { ...chain, nodes: [step('a', 'dotted'), step('a.b', 'double')], edges: [wire('ghost', 'a.b')] };
    expect(compileFlow(graph, new Map(registry).set(dotted.id, dotted))).toMatchObject({
      ok: false, diagnostics: ['Unknown endpoint in ghost → a.b.', 'Missing required input a.b.input.'],
    });
  });

  it('returns the graph as read beside the resolved graph', () => {
    const plan = compileFlow({ ...chain, extra: true }, registry);
    expect(plan).toMatchObject({ ok: true, parsed: chain, graph: chain });
    expect(compileFlow({ ...chain, edges: [] }, registry)).toMatchObject({ ok: false, parsed: { ...chain, edges: [] } });
    expect(compileFlow(null, registry)).toEqual({ ok: false, diagnostics: ['Choose a workflow with schema version 1.'] });
  });

  it('validates against contracts that carry no code', async () => {
    const contract = define.contract({
      id: 'triple', version: 1, inputs: { input: { schema: 'number@1' } }, output: { port: 'value', schema: 'number@1' },
      algorithms: { default: { version: 1, settings: noSettings } },
    });
    const graph: FlowGraph = { ...chain, nodes: [step('start', 'constant', 'seven'), step('thrice', 'triple')], edges: [wire('start', 'thrice')] };
    expect(compileFlow(graph, new Map<string, NodeContract<Ports>>([[constant.id, constant], [contract.id, contract]])))
      .toMatchObject({ ok: true });

    const triple = contract.implement({ default: ({ input }) => ({ status: 'ok', value: input * 3 }) });
    expect([...triple.algorithms.keys()]).toEqual([...contract.algorithms.keys()]);
    const runner = createFlowRunner(new Map([[constant.id, constant], [triple.id, triple]]), { source: 'contract' }, {}, { inspection: true });
    const run = await runner.run(graph, () => {});
    expect(run.artifacts?.at(-1)?.outcome).toEqual({ status: 'ok', value: 21 });
  });
});

describe('artifact identity and cache', () => {
  it('hashes equal values equally whatever the key order', async () => {
    expect(canonical({ b: [1, { d: null, c: 'x' }], a: true })).toBe('{"a":true,"b":[1,{"c":"x","d":null}]}');
    expect(await digest({ a: 1, b: 2 })).toBe(await digest({ b: 2, a: 1 }));
    expect(await digest({ a: 1 })).not.toBe(await digest({ a: 2 }));
    expect(await digest('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('evicts the least recently used entry by count and by size', () => {
    const cache = createArtifactCache<string>({ byteLimit: 100, entryLimit: 2 });
    cache.remember('a', 'A', 10);
    cache.remember('b', 'B', 10);
    expect(cache.recall('a')).toBe('A');
    cache.remember('c', 'C', 10);
    expect([cache.recall('a'), cache.recall('b'), cache.recall('c')]).toEqual(['A', undefined, 'C']);

    cache.remember('big', 'BIG', 95);
    expect([cache.recall('a'), cache.recall('c'), cache.recall('big')]).toEqual([undefined, undefined, 'BIG']);
    expect(cache.bytes).toBe(95);

    expect(cache.remember('huge', 'HUGE', 101)).toBe(false);
    expect(cache.remember('big', 'REPLACED', 101)).toBe(false);
    expect(cache.recall('big')).toBe('BIG');
    cache.clear();
    expect([cache.size, cache.bytes]).toEqual([0, 0]);
  });

  it('gives no size estimate for a value that JSON cannot represent', () => {
    expect(estimateJsonBytes({ text: 'abcd' })).toBe(2 * '{"text":"abcd"}'.length);
    expect(estimateJsonBytes({ count: 1n })).toBeUndefined();
    expect(estimateJsonBytes(undefined)).toBeUndefined();
  });
});

describe('running a graph', () => {
  it('keeps running when the update callback throws and hands the exception to the handler', async () => {
    const onUpdateError = vi.fn();
    const failure = new Error('subscriber failed');
    const runner = createFlowRunner(registry, { source: 'isolation' }, {}, { inspection: true, onUpdateError });
    const run = await runner.run(chain, () => { throw failure; });
    expect(run.phase).toBe('complete');
    expect(run.artifacts?.map(({ outcome }) => outcome)).toEqual([{ status: 'ok', value: 7 }, { status: 'ok', value: 14 }]);
    expect(onUpdateError).toHaveBeenCalledWith(failure);
  });

  it.each([false, true])('leaves no step waiting or running after an internal failure (inspection %s)', async (inspection) => {
    // A source that cannot be serialized makes the run fail before any step starts.
    const runner = createFlowRunner(registry, { source: 1n }, {}, { inspection });
    const run = await runner.run(chain, () => {});
    expect(run.phase).toBe('failed');
    expect(run.diagnostics).toHaveLength(1);
    expect(run.nodes.map(({ status }) => status)).toEqual(['cancelled', 'cancelled']);
  });

  it('resolves cancel only after the cancelled algorithm has stopped', async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const slow = define({
      id: 'slow', version: 1, inputs: {}, output: { port: 'value', schema: 'number@1' },
      algorithms: { default: { version: 1, settings: noSettings, async run() {
        entered.resolve();
        await release.promise;
        return { status: 'ok', value: 1 };
      } } },
    });
    const runner = createFlowRunner(new Map([[slow.id, slow]]), { source: 'cancel' });
    const result = runner.run({ ...chain, nodes: [step('only', 'slow')], edges: [] }, () => {});
    await entered.promise;
    let stopped = false;
    const cancelled = runner.cancel().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release.resolve();
    await cancelled;
    expect((await result).phase).toBe('cancelled');
    await runner.cancel();
  });

  it('carries an outcome code into the node report', async () => {
    const empty = define({
      id: 'empty', version: 1, inputs: {}, output: { port: 'value', schema: 'number@1' },
      algorithms: { default: { version: 1, settings: noSettings,
        run: () => ({ status: 'insufficient-evidence', reason: 'Nothing was visible.', code: 'nothing-visible' }) } },
    });
    const runner = createFlowRunner(new Map([[empty.id, empty], [double.id, double]]), { source: 'codes' });
    const run = await runner.run({ ...chain, nodes: [step('start', 'empty'), step('twice', 'double')] }, () => {});
    expect(run.nodes[0]).toMatchObject({ status: 'unavailable', reason: 'Nothing was visible.', code: 'nothing-visible' });
    expect(run.nodes[1]).toMatchObject({ status: 'blocked', reason: 'input needs start (Nothing was visible.).' });
    expect(run.nodes[1].code).toBeUndefined();
  });

  it('lets a domain adapter project each snapshot through the public entry point', async () => {
    const runner = createProjectedFlowRunner(registry, { source: 'projection' }, {}, {}, (snapshot, nodes, artifacts) => {
      const last = artifacts.get('twice')?.outcome;
      return { phase: snapshot.phase, producer: nodes.get('twice')?.producers.get('input'), value: last?.status === 'ok' ? last.value : undefined };
    });
    expect(await runner.run(chain, () => {})).toEqual({ phase: 'complete', producer: 'start', value: 14 });
  });

  it.each(['running', 'complete'])('rejects a projection error during the %s phase', async (phase) => {
    const failure = new Error('projection failed');
    const runner = createProjectedFlowRunner(registry, { source: 'projection' }, {}, {}, (snapshot) => {
      if (snapshot.phase === phase) throw failure;
      return snapshot;
    });
    await expect(runner.run(chain, () => {})).rejects.toBe(failure);
    await runner.cancel();
  });
});
