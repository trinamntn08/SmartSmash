import { edge, node } from './graph.js';
import type { FlowGraph } from './ports.js';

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
    edge('flight', 'tracks', 'contacts', 'flight'),
    edge('tracks', 'tracks', 'contacts', 'players'),
    edge('flight', 'tracks', 'rallies', 'flight'),
    edge('contacts', 'events', 'rallies', 'contacts'),
    edge('shuttle', 'candidates', 'replay', 'shuttleCandidates'),
    edge('flight', 'tracks', 'replay', 'shuttleTracks'),
    edge('contacts', 'events', 'replay', 'contacts'),
    edge('rallies', 'intervals', 'replay', 'rallies'),
  ],
};

// Keep the expensive detector comparison independent of the player and pose branches.
const input = fullBadmintonFlow.nodes.filter(n => ['recording','samples','court'].includes(n.id));
const sampling = [edge('recording','source','samples','source'), edge('samples','plan','court','frames')];
const detectors = ['bright-motion', 'yolo11s-shuttle', 'tracknet-v3', 'wasb'];
export const shuttleComparison: FlowGraph = {
  schemaVersion: 1, id: 'shuttle-comparison',
  nodes: [...input, ...detectors.flatMap(id=>[
    node(id, 'shuttle.detect', id),
    node(id + '-observed', 'shuttle.track', 'observed-paths'),
    node(id + '-kalman', 'shuttle.track', 'kalman'),
  ])],
  edges: [...sampling, ...detectors.flatMap(id=>[
    edge('samples','plan',id,'frames'), edge('court','fit',id,'court'),
    edge(id,'candidates',id + '-observed','candidates'), edge(id,'candidates',id + '-kalman','candidates'),
  ])],
};

const fits = ['planar', 'gravity', 'drag', 'net-plane'];
export const flightLaboratory: FlowGraph = {
  schemaVersion: 1, id: 'flight-laboratory',
  nodes: [
    ...input, node('shuttle','shuttle.detect','tracknet-v3'), node('flight','shuttle.track','kalman'),
    node('contacts','contact.detect','cue-fusion'), node('shots','shot.classify','trajectory-rules'),
    node('native','shuttle.refine','native-windows'), node('detail','shuttle.track','observed-paths'),
    node('refined','contact.detect','visual-turns'),
    ...fits.map(id=>node(id, 'flight.fit', id)),
  ],
  edges: [
    ...sampling, edge('samples','plan','shuttle','frames'), edge('court','fit','shuttle','court'),
    edge('shuttle','candidates','flight','candidates'), edge('flight','tracks','contacts','flight'),
    edge('court','fit','contacts','court'), edge('flight','tracks','shots','flight'),
    edge('contacts','events','shots','contacts'), edge('contacts','events','native','contacts'),
    edge('court','fit','native','court'), edge('native','candidates','detail','candidates'),
    edge('detail','tracks','refined','flight'), edge('court','fit','refined','court'),
    ...fits.flatMap(id=>[edge('court','fit',id,'court'), edge('flight','tracks',id,'flight'), edge('contacts','events',id,'contacts')]),
  ],
};
