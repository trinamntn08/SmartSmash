import type { FlowGraph } from './contracts.js';

const stages = {
  recording: 'local-avc', court: 'detect-court', players: 'track-players',
  'active-play': 'analyze-active-play', replay: 'automatic-overlays',
};

export const automaticReplay: FlowGraph = {
  id: 'automatic-replay-v1', schemaVersion: 1,
  nodes: /* @__PURE__ */ Object.entries(stages).map(([id, algorithm]) => ({
    id, contract: { id: `automatic.${id}`, version: 1 }, algorithm: { id: algorithm, version: 1 }, params: {},
  })),
  edges: [
    { from: { node: 'recording', port: 'source' }, to: { node: 'court', port: 'source' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'players', port: 'court' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'active-play', port: 'court' } },
    { from: { node: 'recording', port: 'source' }, to: { node: 'replay', port: 'source' } },
    { from: { node: 'court', port: 'fit' }, to: { node: 'replay', port: 'court' } },
    { from: { node: 'players', port: 'tracks' }, to: { node: 'replay', port: 'tracks' } },
    { from: { node: 'active-play', port: 'rallies' }, to: { node: 'replay', port: 'rallies' } },
  ],
};
