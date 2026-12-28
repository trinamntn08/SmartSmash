import { expect, it } from 'vitest';
import { analysisFlowCatalog, validateAnalysisFlow } from '../../src/analysis/badminton';
import { builtinWorkflows } from '../../src/analysis/workflows/library';

it('lists selectable temporal detectors, motion filters, classifiers and flight models', () => {
  const names = analysisFlowCatalog.flatMap(stage => stage.algorithms.map(a => a.ref.id));
  expect(names).toEqual(expect.arrayContaining(['tracknet-v3', 'wasb', 'kalman', 'visual-turns', 'cue-fusion',
    'native-windows', 'trajectory-rules', 'planar', 'gravity', 'drag', 'net-plane']));
});

it('preserves both existing workflows and validates each experiment through JSON', () => {
  expect(builtinWorkflows.map(w => w.key)).toEqual(expect.arrayContaining(['near', 'full', 'shuttles', 'flight']));
  for (const {graph} of builtinWorkflows) {
    expect(validateAnalysisFlow(JSON.parse(JSON.stringify(graph)))).toEqual([]);
  }
  const graph = builtinWorkflows.find(w => w.key === 'shuttles')!.graph;
  const trackers = graph.nodes.filter(n => n.contract.id === 'shuttle.track');
  expect(trackers.length).toBeGreaterThanOrEqual(4);
  expect(new Set(graph.edges.filter(e => trackers.some(n => n.id === e.to.node)).map(e => e.from.node)).size).toBeLessThan(trackers.length);
});
