import type { Endpoint, FlowNode, FlowParameters } from './ports.js';

/** A version-1 node. Presets list their steps with these helpers. */
export const node = (id: string, contract: string, algorithm: string, params: FlowParameters = {}): FlowNode => ({
  id, contract: { id: contract, version: 1 }, algorithm: { id: algorithm, version: 1 }, params,
});

const endpoint = (node: string, port: string): Endpoint => ({ node, port });

/** A connection from one node's output port to another node's input port. */
export const edge = (from: string, output: string, to: string, input: string) => ({
  from: endpoint(from, output), to: endpoint(to, input),
});
