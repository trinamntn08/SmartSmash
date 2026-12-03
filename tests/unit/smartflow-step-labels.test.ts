import { expect, it } from 'vitest';
import { analysisFlowCatalog } from '../../src/analysis/badminton';
import { algorithmLabel, stepLabel, taskLabel } from '../../src/rd-pipeline/step-labels';

it('names every step and algorithm of the catalog by its title', () => {
  for (const { contract, title, algorithms } of analysisFlowCatalog) {
    expect(taskLabel(contract.id)).toBe(title);
    for (const algorithm of algorithms) {
      expect(algorithmLabel(algorithm.ref.id)).toBe(algorithm.title);
      expect(stepLabel({ contract, algorithm: algorithm.ref })).toBe(`${title} – ${algorithm.title}`);
    }
  }
});

it('shows the names SmartFlow uses for known steps, whatever their version', () => {
  expect(taskLabel('player.detect')).toBe('Detect players');
  expect(algorithmLabel('yolo11n-pose')).toBe('YOLO11n Pose');
  expect(stepLabel({ contract: { id: 'court.fit', version: 1 }, algorithm: { id: 'active-court-lines', version: 1 } }))
    .toBe('Fit court – Court-line fitting');
  expect(stepLabel({ contract: { id: 'replay.output', version: 9 }, algorithm: { id: 'near-side-overlays', version: 9 } }))
    .toBe('Render replay – Near-side overlays');
});

it('makes a readable name from an ID the catalog does not list', () => {
  expect(taskLabel('shuttle.speedEstimate')).toBe('Shuttle speed Estimate');
  expect(algorithmLabel('kalman-filter.v2')).toBe('Kalman filter v2');
  expect(taskLabel('constructor')).toBe('Constructor');
  expect(taskLabel('')).toBe('');
  expect(stepLabel({ contract: { id: 'pose.estimate', version: 1 }, algorithm: { id: 'openPose', version: 1 } }))
    .toBe('Pose estimate – Open Pose');
});

it('keeps step names and algorithm names apart', () => {
  expect(taskLabel('yolo11n-pose')).toBe('Yolo11n pose');
  expect(algorithmLabel('player.detect')).toBe('Player detect');
});
