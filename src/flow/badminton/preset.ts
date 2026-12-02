import type { Endpoint, FlowGraph, FlowNode, FlowParameters, PlayerDetectorId } from './contracts.js';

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

export const fullBadmintonFlow: FlowGraph = {
  ...nearSideFlow,
  id: 'badminton-analysis',
  nodes: [
    ...nearSideFlow.nodes.filter(({ id }) => id !== 'replay').map((item) => item.id === 'samples'
      ? { ...item, params: { ...item.params, shuttlePeriodUs: 32_000 } } : item),
    node('net', 'net.detect', 'court-guided-net'),
    node('shuttle', 'shuttle.detect', 'bright-motion'),
    node('flight', 'shuttle.track', 'observed-paths'),
    node('audio', 'audio.transients', 'aac-transients'),
    node('contacts', 'contact.detect', 'player-and-audio-turns'),
    node('rallies', 'rally.segment', 'supported-shuttle-intervals'),
    node('replay', 'replay.output', 'near-side-overlays'),
  ],
  edges: [
    ...nearSideFlow.edges,
    edge('court', 'fit', 'net', 'court'),
    edge('net', 'net', 'replay', 'net'),
    edge('net', 'net', 'people', 'net'),
    edge('net', 'net', 'tracks', 'net'),
    edge('samples', 'plan', 'shuttle', 'frames'),
    edge('court', 'fit', 'shuttle', 'court'),
    edge('shuttle', 'candidates', 'flight', 'candidates'),
    edge('recording', 'source', 'audio', 'source'),
    edge('flight', 'tracks', 'contacts', 'flight'),
    edge('tracks', 'tracks', 'contacts', 'players'),
    edge('audio', 'transients', 'contacts', 'audio'),
    edge('flight', 'tracks', 'rallies', 'flight'),
    edge('contacts', 'events', 'rallies', 'contacts'),
    edge('shuttle', 'candidates', 'replay', 'shuttleCandidates'),
    edge('flight', 'tracks', 'replay', 'shuttleTracks'),
    edge('contacts', 'events', 'replay', 'contacts'),
    edge('rallies', 'intervals', 'replay', 'rallies'),
  ],
};

export function withPlayerDetector(graph: FlowGraph, id: PlayerDetectorId): FlowGraph {
  const detector = graph.nodes.find((item) => item.contract.id === 'player.detect');
  return {
    ...graph,
    nodes: graph.nodes.map((item) => item === detector
      ? { ...item, algorithm: { id, version: 1 } }
      : item),
  };
}
