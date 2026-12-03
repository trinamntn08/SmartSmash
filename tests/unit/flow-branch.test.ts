import { describe, expect, it } from 'vitest';
import {
  analysisConnectionIssue, analysisFlowCatalog, nearSideFlow, readBranch,
  type DetectedCourt, type FlowGraph, type FlowNodeArtifact, type FlowPortValues, type FlowRun, type FlowSchema, type FlowSource,
} from '../../src/analysis/badminton';

const source: FlowSource = {
  sourceSha256: 'c'.repeat(64), trackId: 1, byteLength: 1000, framingId: 'framing', codec: 'avc1.640028',
  width: 320, height: 240, playbackOffsetUs: 0, timeBase: { numerator: 1, denominator: 10 },
};
const court: DetectedCourt = {
  status: 'detected', corners: [{ x: 10, y: 230 }, { x: 310, y: 230 }, { x: 250, y: 60 }, { x: 70, y: 60 }], lines: [],
};
// Distinct arrays stand in for each step's output, so a test can tell which step a value came from.
const detections = (): FlowPortValues['player-detections@1'] => [];
const tracks = (): FlowPortValues['player-tracks@1'] => ({ result: { status: 'unavailable', reason: 'insufficient-evidence' }, sourceFrames: [] });
const alignment: FlowPortValues['frame-evidence@1'] = [];

function artifact<Schema extends FlowSchema>(nodeId: string, schema: Schema, value: FlowPortValues[Schema]): FlowNodeArtifact {
  return { nodeId, port: 'out', key: nodeId, schema, outcome: { status: 'ok', value } };
}
function run(graph: FlowGraph, artifacts: readonly FlowNodeArtifact[], phase: FlowRun['phase'] = 'complete'): FlowRun {
  return { schemaVersion: 1, id: 'run', graph, source, provenance: {}, phase, nodes: [], artifacts };
}

// The near-side preset with a second detector and tracker on the same alignment and court.
const second = { people: detections(), tracks: tracks() };
const first = { people: detections(), tracks: tracks() };
const copy = (id: string, as: string) => ({ ...nearSideFlow.nodes.find((node) => node.id === id)!, id: as });
const edge = (from: string, output: string, to: string, input: string) =>
  ({ from: { node: from, port: output }, to: { node: to, port: input } });
const twoDetectors: FlowGraph = {
  ...nearSideFlow, id: 'two-detectors',
  nodes: [...nearSideFlow.nodes, copy('people', 'people2'), copy('tracks', 'tracks2')],
  edges: [
    ...nearSideFlow.edges,
    edge('samples', 'plan', 'people2', 'frames'), edge('court', 'fit', 'people2', 'court'),
    edge('alignment', 'evidence', 'people2', 'evidence'),
    edge('people2', 'detections', 'tracks2', 'detections'), edge('court', 'fit', 'tracks2', 'court'),
  ],
};
const outputs = [
  artifact('court', 'court-fit@1', court), artifact('alignment', 'frame-evidence@1', alignment),
  artifact('people', 'player-detections@1', first.people), artifact('tracks', 'player-tracks@1', first.tracks),
  artifact('people2', 'player-detections@1', second.people), artifact('tracks2', 'player-tracks@1', second.tracks),
];

describe('reading a run from one selected step', () => {
  it('shows a step with everything upstream of it and nothing from a sibling branch', () => {
    const branch = readBranch(run(twoDetectors, outputs), 'tracks2', true);
    expect(branch.schema).toBe('player-tracks@1');
    expect(branch.value('player-tracks@1')).toBe(second.tracks);
    expect(branch.value('player-detections@1')).toBe(second.people);
    expect(branch.value('court-fit@1')).toBe(court);
    expect([branch.detectorId, branch.trackerId, branch.ambiguous]).toEqual(['people2', 'tracks2', undefined]);
    expect(readBranch(run(twoDetectors, outputs), 'tracks').value('player-detections@1')).toBe(first.people);
  });

  it('shows a replay step exactly what is wired to it', () => {
    const branch = readBranch(run(twoDetectors, outputs), 'replay', true);
    expect(branch.value('player-detections@1')).toBe(first.people);
    expect(branch.value('player-tracks@1')).toBe(first.tracks);
    expect([branch.detectorId, branch.trackerId]).toEqual(['people', 'tracks']);
    // The frame plan feeds other steps but not the replay step, so it is not part of what replay shows.
    const withPlan = [...outputs, artifact('samples', 'frame-plan@1', { court: [], players: [] })];
    expect(readBranch(run(twoDetectors, withPlan), 'replay').value('frame-plan@1')).toBeUndefined();
    expect(readBranch(run(twoDetectors, withPlan), 'people').value('frame-plan@1')).toEqual({ court: [], players: [] });
  });

  it('adds the one detector and tracker fed by an alignment or detection step when overlays are wanted', () => {
    const single = run(nearSideFlow, outputs.slice(0, 4));
    expect(readBranch(single, 'alignment').value('player-detections@1')).toBeUndefined();
    const branch = readBranch(single, 'alignment', true);
    expect(branch.value('player-detections@1')).toBe(first.people);
    expect(branch.value('player-tracks@1')).toBe(first.tracks);
    expect([branch.detectorId, branch.trackerId, branch.schema]).toEqual(['people', 'tracks', 'frame-evidence@1']);
    const detector = readBranch(run(twoDetectors, outputs), 'people2', true);
    expect([detector.detectorId, detector.trackerId]).toEqual(['people2', 'tracks2']);
    expect(detector.value('player-tracks@1')).toBe(second.tracks);
  });

  it('asks for a choice when several detectors or trackers share the selection', () => {
    const shared = readBranch(run(twoDetectors, outputs), 'alignment', true);
    expect([shared.ambiguous, shared.detectorId, shared.trackerId]).toEqual(['detector', undefined, undefined]);
    expect(shared.value('player-detections@1')).toBeUndefined();

    const twoTrackers: FlowGraph = {
      ...nearSideFlow, id: 'two-trackers', nodes: [...nearSideFlow.nodes, copy('tracks', 'tracks2')],
      edges: [...nearSideFlow.edges, edge('people', 'detections', 'tracks2', 'detections'), edge('court', 'fit', 'tracks2', 'court')],
    };
    const branch = readBranch(run(twoTrackers, outputs), 'people', true);
    expect([branch.ambiguous, branch.detectorId, branch.trackerId]).toEqual(['tracker', 'people', undefined]);
    expect(branch.value('player-tracks@1')).toBeUndefined();
  });

  it('has nothing to show for a cancelled run, no run, no selection or a failed step', () => {
    for (const branch of [
      readBranch(run(nearSideFlow, outputs, 'cancelled'), 'tracks', true), readBranch(null, 'tracks', true),
      readBranch(run(nearSideFlow, outputs), null, true),
    ]) {
      expect(branch.value('court-fit@1')).toBeUndefined();
      expect([branch.schema, branch.detectorId, branch.trackerId, branch.ambiguous]).toEqual([undefined, undefined, undefined, undefined]);
    }
    const failed: FlowNodeArtifact = {
      nodeId: 'court', port: 'fit', key: 'court', schema: 'court-fit@1', outcome: { status: 'insufficient-evidence', reason: 'No court.' },
    };
    const branch = readBranch(run(nearSideFlow, [failed]), 'court');
    expect(branch.schema).toBe('court-fit@1');
    expect(branch.value('court-fit@1')).toBeUndefined();
  });
});

describe('what the stage catalog tells an editor', () => {
  it('names every stage, algorithm and parameter', () => {
    for (const { contract, title, algorithms } of analysisFlowCatalog) {
      expect(title).not.toBeUndefined();
      for (const { ref, title: algorithmTitle, defaults, parameters } of algorithms) {
        expect(algorithmTitle).not.toBeUndefined();
        expect(Object.keys(parameters)).toEqual(Object.keys(defaults));
        for (const [name, rule] of Object.entries(parameters)) {
          expect(rule.defaultValue).toBe(defaults[name]);
          expect(rule.label).not.toBeUndefined();
        }
      }
    }
    const detect = analysisFlowCatalog.find(({ contract }) => contract.id === 'player.detect')!;
    expect([detect.title, detect.algorithms.map(({ title }) => title)]).toEqual([
      'Detect players', ['EfficientDet Lite0 (near-side crop)', 'EfficientDet Lite0 (full frame)', 'YOLO11n Pose'],
    ]);
    expect(detect.algorithms[0].parameters).toEqual({
      scoreThreshold: { defaultValue: 0.28, min: 0, max: 1, label: 'Detection confidence threshold' },
      maxResults: { defaultValue: 5, min: 1, max: 32, integer: true, label: 'Maximum person boxes' },
    });
  });

  it('checks a connection against the stage contracts', () => {
    const end = (node: string, port: string) => ({ node, port });
    expect(analysisConnectionIssue(nearSideFlow, end('alignment', 'evidence'), end('replay', 'alignment'))).toBeNull();
    expect(analysisConnectionIssue(nearSideFlow, end('tracks', 'tracks'), end('people', 'evidence')))
      .toBe('tracks.tracks is incompatible with people.evidence.');
    expect(analysisConnectionIssue(twoDetectors, end('people2', 'detections'), end('tracks2', 'detections'))).toBeNull();
  });
});
