import type { Endpoint, FlowGraph, FlowNode, FlowParameters, PlayerDetectorId } from './contracts';

const node = (id: string, contract: string, algorithm: string, params: FlowParameters = {}): FlowNode => ({
  id, contract: { id: contract, version: 1 }, algorithm: { id: algorithm, version: 1 }, params,
});

const endpoint = (node: string, port: string): Endpoint => ({ node, port });
const edge = (from: string, output: string, to: string, input: string) => ({
  from: endpoint(from, output), to: endpoint(to, input),
});

export const nearSideFlow: FlowGraph = {
  schemaVersion: 1,
  id: 'near-side-comparison',
  nodes: [
    node('recording', 'recording.input', 'local-avc'),
    node('samples', 'frames.plan', 'court-and-player-samples', { periodUs: 166_667 }),
    node('court', 'court.fit', 'active-court-lines'),
    node('alignment', 'frames.prepare', 'court-offset-and-cuts', { cutPeriodUs: 66_000 }),
    node('people', 'player.detect', 'efficientdet-near-crop', { scoreThreshold: 0.28, maxResults: 5 }),
    node('tracks', 'player.track', 'near-side-identity'),
    node('replay', 'replay.output', 'near-side-overlays'),
  ],
  edges: [
    edge('recording', 'source', 'samples', 'source'),
    edge('samples', 'plan', 'court', 'frames'),
    edge('samples', 'plan', 'alignment', 'frames'),
    edge('court', 'fit', 'alignment', 'court'),
    edge('samples', 'plan', 'people', 'frames'),
    edge('court', 'fit', 'people', 'court'),
    edge('alignment', 'evidence', 'people', 'evidence'),
    edge('people', 'detections', 'tracks', 'detections'),
    edge('court', 'fit', 'tracks', 'court'),
    edge('recording', 'source', 'replay', 'source'),
    edge('court', 'fit', 'replay', 'court'),
    edge('alignment', 'evidence', 'replay', 'alignment'),
    edge('people', 'detections', 'replay', 'detections'),
    edge('tracks', 'tracks', 'replay', 'tracks'),
  ],
};

export function withPlayerDetector(graph: FlowGraph, id: PlayerDetectorId): FlowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((item) => item.contract.id === 'player.detect'
      ? { ...item, algorithm: { id, version: 1 } }
      : item),
  };
}
