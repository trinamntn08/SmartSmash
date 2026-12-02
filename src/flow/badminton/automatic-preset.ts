import { edge, node } from './graph.js';
import type { FlowGraph } from './ports.js';

export const automaticReplay: FlowGraph = {
  id: 'automatic-replay-v1', schemaVersion: 1,
  nodes: [
    node('recording', 'automatic.recording', 'local-avc'),
    node('court', 'automatic.court', 'detect-court'),
    node('players', 'automatic.players', 'track-players'),
    node('active-play', 'automatic.active-play', 'analyze-active-play'),
    node('replay', 'automatic.replay', 'automatic-overlays'),
  ],
  edges: [
    edge('recording', 'source', 'court', 'source'),
    edge('court', 'fit', 'players', 'court'),
    edge('court', 'fit', 'active-play', 'court'),
    edge('recording', 'source', 'replay', 'source'),
    edge('court', 'fit', 'replay', 'court'),
    edge('players', 'tracks', 'replay', 'tracks'),
    edge('active-play', 'rallies', 'replay', 'rallies'),
  ],
};
