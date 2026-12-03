import { describe, expect, it } from 'vitest';
import {
  connectionIssue, createNodeFactory, flowLimits, noSettings, numberSettings, readFlowGraph,
  type FlowGraph, type FlowNode, type NodeContract,
} from '../../src/flow';

type Ports = { 'number@1': number; 'text@1': string };
const defineNode = createNodeFactory<Ports>();
const algorithms = { default: { version: 1, settings: noSettings } };
const contracts: readonly NodeContract<Ports>[] = [
  defineNode.contract({ id: 'source', version: 1, inputs: {}, output: { port: 'value', schema: 'number@1' }, algorithms }),
  defineNode.contract({
    id: 'double', version: 1, inputs: { input: { schema: 'number@1' }, extra: { schema: 'number@1', optional: true } },
    output: { port: 'value', schema: 'number@1' }, algorithms,
  }),
  defineNode.contract({ id: 'label', version: 1, inputs: { input: { schema: 'number@1' } }, output: { port: 'text', schema: 'text@1' }, algorithms }),
];
const registry = new Map(contracts.map((contract) => [contract.id, contract]));

const node = (id: string, contract: string, version = 1): FlowNode =>
  ({ id, contract: { id: contract, version }, algorithm: { id: 'default', version: 1 }, params: {} });
const end = (node: string, port: string) => ({ node, port });
// a → b → c, with a text step d and a step e whose contract version the registry does not have.
const graph: FlowGraph = {
  schemaVersion: 1, id: 'chain',
  nodes: [node('a', 'source'), node('b', 'double'), node('c', 'double'), node('d', 'label'), node('e', 'double', 2)],
  edges: [{ from: end('a', 'value'), to: end('b', 'input') }, { from: end('b', 'value'), to: end('c', 'input') }],
};
const issue = (from: readonly [string, string], to: readonly [string, string], target = graph) =>
  connectionIssue(target, registry, end(...from), end(...to));

describe('checking a connection before it is added', () => {
  it('accepts an output wired to a free or an occupied input of the same schema', () => {
    expect(issue(['a', 'value'], ['c', 'extra'])).toBeNull();
    expect(issue(['a', 'value'], ['c', 'input'])).toBeNull();
    expect(issue(['c', 'value'], ['d', 'input'])).toBeNull();
  });

  it('names both ends when the schemas, a port or a contract do not match', () => {
    expect(issue(['d', 'text'], ['b', 'input'])).toBe('d.text is incompatible with b.input.');
    expect(issue(['a', 'value'], ['b', 'missing'])).toBe('a.value is incompatible with b.missing.');
    expect(issue(['a', 'other'], ['b', 'input'])).toBe('a.other is incompatible with b.input.');
    expect(issue(['a', 'value'], ['e', 'input'])).toBe('a.value is incompatible with e.input.');
    expect(issue(['e', 'value'], ['b', 'input'])).toBe('e.value is incompatible with b.input.');
    expect(issue(['ghost', 'value'], ['b', 'input'])).toBe('ghost.value is incompatible with b.input.');
  });

  it('refuses an edge whose source is the target or downstream of it', () => {
    expect(issue(['c', 'value'], ['b', 'input'])).toBe('Connecting c.value to b.input forms a cycle.');
    expect(issue(['c', 'value'], ['b', 'extra'])).toBe('Connecting c.value to b.extra forms a cycle.');
    expect(issue(['b', 'value'], ['b', 'extra'])).toBe('Connecting b.value to b.extra forms a cycle.');
  });

  it('still answers for a graph that already contains a cycle', () => {
    const cyclic: FlowGraph = { ...graph, edges: [...graph.edges, { from: end('c', 'value'), to: end('b', 'extra') }] };
    expect(issue(['a', 'value'], ['b', 'extra'], cyclic)).toBeNull();
    expect(issue(['c', 'value'], ['b', 'input'], cyclic)).toBe('Connecting c.value to b.input forms a cycle.');
  });
});

describe('what an editor can read from the engine', () => {
  it('shares the graph size limits the reader enforces', () => {
    expect(flowLimits).toEqual({ nodes: 64, edges: 256 });
    const nodes = Array.from({ length: flowLimits.nodes + 1 }, (_, index) => node(`n${index}`, 'source'));
    expect(() => readFlowGraph({ ...graph, nodes, edges: [] })).toThrow('A workflow needs 1 to 64 steps.');
    expect(readFlowGraph({ ...graph, nodes: nodes.slice(1), edges: [] }).nodes).toHaveLength(flowLimits.nodes);
  });

  it('keeps the rules of a settings table beside its reader', () => {
    const rules = { period: { defaultValue: 5, min: 1, max: 9, integer: true, label: 'Period (ms)' } };
    const settings = numberSettings(rules);
    expect(settings.parameters).toEqual(rules);
    expect(settings({})).toEqual({ period: 5 });
    expect(noSettings.parameters).toEqual({});
  });

  it('carries a title on a contract and on each algorithm through to the runnable definition', () => {
    const contract = defineNode.contract({
      id: 'titled', version: 1, title: 'Read a number', inputs: {}, output: { port: 'value', schema: 'number@1' },
      algorithms: { fixed: { version: 1, title: 'Fixed value', settings: noSettings } },
    });
    expect([contract.title, contract.algorithms.get('fixed')?.title]).toEqual(['Read a number', 'Fixed value']);
    const definition = contract.implement({ fixed: () => ({ status: 'ok', value: 7 }) });
    expect([definition.title, definition.algorithms.get('fixed')?.title]).toEqual(['Read a number', 'Fixed value']);
    expect(contracts[0].title).toBeUndefined();
  });
});
