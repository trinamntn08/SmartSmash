import { expect, it } from 'vitest';
import { compareStrokeTimes, directionChangeCandidates } from '../../scripts/stroke-benchmark';

it('matches each candidate and reference at most once', () => {
  expect(compareStrokeTimes([100_000, 300_000, 900_000], [20_000, 120_000, 176_000, 950_000], 80_000)).toEqual({
    referenceEvents: 3, detectedEvents: 4, matches: 2, precision: 0.5, recall: 2 / 3,
    medianAbsoluteErrorUs: 65_000,
  });
  expect(compareStrokeTimes([50], [], 167)).toEqual({
    referenceEvents: 1, detectedEvents: 0, matches: 0, precision: null, recall: 0, medianAbsoluteErrorUs: null,
  });
});

it('proposes one stroke at a supported reversal and leaves a smooth flight alone', () => {
  const times = Array.from({ length: 31 }, (_, index) => Math.round(index / 30 * 1_000_000));
  const smooth = times.map((timeUs, index) => ({ timeUs, x: 200 + 5 * index, y: 150, confidence: 0.9 }));
  const reversal = smooth.map((point, index) => ({ ...point, x: 200 + (index <= 15 ? index : 30 - index) * 5 }));
  expect(directionChangeCandidates(times, smooth)).toEqual([]);
  expect(directionChangeCandidates(times, reversal)).toEqual([500_000]);
  expect(directionChangeCandidates(times, reversal.map((point) => ({ ...point, confidence: 0.2 })))).toEqual([]);
});
