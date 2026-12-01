import { describe, expect, it } from 'vitest';
import { scoreCourtFrame, type CourtLabels, type CourtObservation } from '../../scripts/court-benchmark';

const sourceSha256 = 'a'.repeat(64);
const frame = { frameNumber: 8, timeUs: 233_333, width: 640, height: 480 };
const labels: CourtLabels = {
  ...frame, schemaVersion: 1, sourceSha256, reference: 'court', courtSizeM: { width: 6.1, length: 13.4 },
  landmarks: [
    { id: 'near-service', image: { x: 120, y: 240 }, court: { x: 2, y: 4 } },
    { id: 'far-service', image: { x: 130, y: 300 }, court: { x: 3, y: 10 } },
  ],
};
const observation: CourtObservation = {
  ...frame, frameId: `${sourceSha256}:1:9`, decision: 'Court detected',
  corners: [{ x: 110, y: 200 }, { x: 171, y: 200 }, { x: 171, y: 334 }, { x: 110, y: 334 }],
};

describe('court benchmark', () => {
  it('scores independent landmarks in pixels and metres by court half', () => {
    const result = scoreCourtFrame(labels, observation);
    expect(result.outcome).toBe('scored');
    expect(result.metrics?.all.count).toBe(2);
    expect(result.metrics?.near.count).toBe(1);
    expect(result.metrics?.far.count).toBe(1);
    expect(result.metrics?.all.pixels.median).toBeCloseTo(10);
    expect(result.metrics?.all.metres.p90).toBeCloseTo(1);
  });

  it('reports an unlabeled half explicitly', () => {
    const result = scoreCourtFrame({ ...labels, landmarks: [labels.landmarks[0]] }, observation);
    expect(result.metrics?.far).toEqual({ count: 0, pixels: { median: null, p90: null }, metres: { median: null, p90: null } });
  });

  it('rejects mismatched sources, frames, and image sizes', () => {
    expect(() => scoreCourtFrame({ ...labels, sourceSha256: 'b'.repeat(64) }, observation)).toThrow('different recordings');
    expect(() => scoreCourtFrame({ ...labels, timeUs: 200_000 }, observation)).toThrow('different presentation frames');
    expect(() => scoreCourtFrame({ ...labels, width: 641 }, observation)).toThrow('different presentation frames');
  });

  it('distinguishes abstention, missing observation, and spurious detection', () => {
    const noCourt: CourtLabels = { ...labels, reference: 'no-court', landmarks: [] };
    const withheld = { ...observation, corners: null, decision: 'Court unavailable' };
    expect(scoreCourtFrame(noCourt, withheld).outcome).toBe('correct-withhold');
    expect(scoreCourtFrame(labels, withheld).outcome).toBe('missed-court');
    expect(scoreCourtFrame(noCourt, { ...withheld, decision: 'Court analysis could not finish' }).outcome).toBe('no-observation');
    expect(scoreCourtFrame(noCourt, observation).outcome).toBe('unexpected-detection');
  });

  it('reports unusable geometry and rejects labels outside the linked frame', () => {
    const point = { x: 110, y: 200 };
    expect(scoreCourtFrame(labels, { ...observation, corners: [point, point, point, point] }).outcome).toBe('invalid-geometry');
    const outside = { ...labels.landmarks[0], image: { x: 640, y: 240 } };
    expect(() => scoreCourtFrame({ ...labels, landmarks: [outside] }, observation)).toThrow('valid court labels');
  });
});
