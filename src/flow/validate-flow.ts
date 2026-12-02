import type { Endpoint, FlowGraph, FlowNode, FlowParameters, Json, VersionRef } from './contracts.js';
import type { NodeDefinition } from './registry.js';

export interface CompiledNode<Ports, Context> {
  readonly node: FlowNode;
  readonly definition: NodeDefinition<Ports, Context>;
  readonly algorithm: NonNullable<ReturnType<NodeDefinition<Ports, Context>['algorithms']['get']>>;
  readonly producers: ReadonlyMap<string, string>;
}

export type CompiledFlow<Ports, Context> =
  | { readonly ok: true; readonly graph: FlowGraph; readonly order: readonly CompiledNode<Ports, Context>[] }
  | { readonly ok: false; readonly diagnostics: readonly string[] };

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
const identifier = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object'
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const version = (value: unknown): value is VersionRef => record(value) && identifier(value.id)
  && typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0;
const endpoint = (value: unknown): value is Endpoint => record(value) && identifier(value.node) && identifier(value.port);

function json(value: unknown, depth = 0): value is Json {
  if (depth > 8) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 64 && value.every((item) => json(item, depth + 1));
  return record(value) && Object.keys(value).length <= 64 && Object.values(value).every((item) => json(item, depth + 1));
}

function parameters(value: unknown): value is FlowParameters {
  return record(value) && json(value);
}

export function readFlowGraph(value: unknown): FlowGraph {
  if (!record(value) || value.schemaVersion !== 1 || !identifier(value.id)
    || !Array.isArray(value.nodes) || value.nodes.length < 1 || value.nodes.length > 64
    || !Array.isArray(value.edges) || value.edges.length > 256) {
    throw new Error('Choose a graph with schema version 1 and 1 to 64 nodes.');
  }
  const nodes = value.nodes.map((item: unknown): FlowNode => {
    if (!record(item) || !identifier(item.id) || !version(item.contract) || !version(item.algorithm) || !parameters(item.params)) {
      throw new Error('Each node needs an ID, a versioned contract and algorithm, and a parameter object.');
    }
    return {
      id: item.id,
      contract: { id: item.contract.id, version: item.contract.version },
      algorithm: { id: item.algorithm.id, version: item.algorithm.version },
      params: structuredClone(item.params),
    };
  });
  const edges = value.edges.map((item: unknown) => {
    if (!record(item) || !endpoint(item.from) || !endpoint(item.to)) {
      throw new Error('Each connection needs source and destination node and port IDs.');
    }
    return { from: { node: item.from.node, port: item.from.port }, to: { node: item.to.node, port: item.to.port } };
  });
  return { schemaVersion: 1, id: value.id, nodes, edges };
}

export function compileFlow<Ports, Context>(input: unknown, registry: ReadonlyMap<string, NodeDefinition<Ports, Context>>): CompiledFlow<Ports, Context> {
  let graph: FlowGraph;
  try {
    graph = readFlowGraph(input);
  } catch (error) {
    return { ok: false, diagnostics: [error instanceof Error ? error.message : 'Invalid graph.'] };
  }

  const diagnostics: string[] = [];
  const nodes = new Map<string, CompiledNode<Ports, Context> & { producers: Map<string, string> }>();
  const seen = new Set<string>();
  for (const node of graph.nodes) {
    if (seen.has(node.id)) {
      diagnostics.push(`Duplicate node ID ${node.id}.`);
      continue;
    }
    seen.add(node.id);
    const definition = registry.get(node.contract.id);
    if (!definition || definition.version !== node.contract.version) {
      diagnostics.push(`${node.id}: unsupported contract ${node.contract.id}@${node.contract.version}.`);
      continue;
    }
    const algorithm = definition.algorithms.get(node.algorithm.id);
    if (!algorithm || algorithm.version !== node.algorithm.version) {
      diagnostics.push(`${node.id}: unsupported algorithm ${node.algorithm.id}@${node.algorithm.version}.`);
      continue;
    }
    try {
      nodes.set(node.id, { node: { ...node, params: algorithm.settings(node.params) }, definition, algorithm, producers: new Map() });
    } catch (error) {
      diagnostics.push(`${node.id}: ${error instanceof Error ? error.message : 'invalid parameters'}`);
    }
  }

  const outgoing = new Map([...nodes.keys()].map((id) => [id, [] as string[]]));
  for (const { from, to } of graph.edges) {
    const source = nodes.get(from.node);
    const target = nodes.get(to.node);
    if (!source || !target) {
      if (!seen.has(from.node) || !seen.has(to.node)) diagnostics.push(`Unknown endpoint in ${from.node} → ${to.node}.`);
      continue;
    }
    const inputSpec = Object.hasOwn(target.definition.inputs, to.port) ? target.definition.inputs[to.port] : undefined;
    if (source.definition.output.port !== from.port || inputSpec?.schema !== source.definition.output.schema) {
      diagnostics.push(`Incompatible ports ${from.node}.${from.port} → ${to.node}.${to.port}.`);
      continue;
    }
    if (target.producers.has(to.port)) {
      diagnostics.push(`Multiple producers for ${to.node}.${to.port}.`);
      continue;
    }
    target.producers.set(to.port, from.node);
    outgoing.get(from.node)!.push(to.node);
  }

  for (const { node, definition, producers } of nodes.values()) {
    for (const [port, spec] of Object.entries(definition.inputs)) {
      if (!spec.optional && !producers.has(port)) diagnostics.push(`Missing required input ${node.id}.${port}.`);
    }
  }
  if (diagnostics.length) return { ok: false, diagnostics };

  const pending = new Map([...nodes].map(([id, entry]) => [id, entry.producers.size]));
  const queue = [...nodes.keys()].filter((id) => pending.get(id) === 0);
  for (let cursor = 0; cursor < queue.length; cursor++) {
    for (const downstream of outgoing.get(queue[cursor])!) {
      const remaining = pending.get(downstream)! - 1;
      pending.set(downstream, remaining);
      if (remaining === 0) queue.push(downstream);
    }
  }
  if (queue.length !== nodes.size) return { ok: false, diagnostics: ['Graph connections form a cycle.'] };
  return {
    ok: true,
    graph: { ...graph, nodes: graph.nodes.map(({ id }) => nodes.get(id)!.node) },
    order: queue.map((id) => nodes.get(id)!),
  };
}
