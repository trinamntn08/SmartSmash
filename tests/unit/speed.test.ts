import { describe, expect, it } from 'vitest';
import { findMeasurementWindow, measureFlightPath, speedKmhFromPathM } from '../../src/measurement/speed';
import type { Outcome } from '../../src/measurement/contracts';

function value<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error(result.issue.message);
  return result.value;
}

function samples(timesUs: readonly number[]) {
  return timesUs.map((timeUs) => ({ timeUs, frameId: String(timeUs) }));
}

describe('smash speed from timed flight positions', () => {
  it('interpolates both endpoints and converts the 30 ms path and its bounds to km/h', () => {
    const marks = samples([10_000, 20_000, 30_000, 40_000, 50_000]);
    const positions = new Map(marks.map(({ frameId, timeUs }) =>
      [frameId, { x: 60 * timeUs / 1_000_000, y: 0, radiusM: 0.01 }]));
    const window = value(findMeasurementWindow(marks, 0));
    const path = value(measureFlightPath(window, positions));
    expect(path.endpoints[0].x).toBeCloseTo(0.9);
    expect(path.endpoints[1].x).toBeCloseTo(2.7);
    expect(path.chordM).toBeCloseTo(1.8);
    expect(path.reversal).toBe(false);
    expect(speedKmhFromPathM(path.pathM)).toBeCloseTo(216);
    expect(speedKmhFromPathM(path.lowerM)).toBeCloseTo(206.4);
    expect(speedKmhFromPathM(path.upperM)).toBeCloseTo(225.6);
  });

  it('preserves measured path length separately from chord length and flags a reversal', () => {
    const marks = samples([15_000, 25_000, 35_000, 45_000]);
    const positions = new Map(marks.map(({ frameId }, index) =>
      [frameId, { x: [0, 1, 0, 2][index], y: 0, radiusM: 0 }]));
    const path = value(measureFlightPath(value(findMeasurementWindow(marks, 0)), positions));
    expect(path).toMatchObject({ pathM: 4, chordM: 2, lowerM: 4, upperM: 4, reversal: true });
  });

  it('reports uncovered endpoints, long gaps, and unavailable projected positions', () => {
    expect(findMeasurementWindow(samples([16_000, 26_000, 36_000, 46_000]), 0))
      .toMatchObject({ ok: false, issue: { code: 'window-uncovered' } });
    expect(findMeasurementWindow(samples([15_000, 26_000, 36_000, 46_000]), 0))
      .toMatchObject({ ok: false, issue: { code: 'mark-gap-too-wide', frameId: '26000' } });
    const window = value(findMeasurementWindow(samples([15_000, 25_000, 35_000, 45_000]), 0));
    expect(measureFlightPath(window, new Map()))
      .toMatchObject({ ok: false, issue: { code: 'flight-position-unavailable', frameId: '15000' } });
  });
});
