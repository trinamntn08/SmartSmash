import { expect, it } from 'vitest';
import type { Point } from '../../src/geometry/projective';
import type { ShuttleCandidateSample } from '../../src/analysis/badminton';
import { createMovingShuttleDetector } from '../../src/analysis/rally/shuttle-flight';
import { trackShuttleCandidates } from '../../src/analysis/rally/shuttle-flow';

const fixed = { x: 0, y: 0 };

it.each([24, 30, 45, 48, 50, 60, 90, 100, 120, 240])('links a full second of clean %i fps samples', (fps) => {
  const input = Array.from({ length: fps + 1 }, (_, i) => ({
    ...sample(i, []), timeUs: Math.round(i * 1_000_000 / fps),
    candidates: [{ point: { x: 100 + 1200 * i / fps, y: 150 }, strength: 125 }],
  }));
  const observed = trackShuttleCandidates(input);
  expect(observed.filter((row) => row.point)).toHaveLength(input.length);
  expect(observed.every((row, i) => row.segment === 1 && row.point === input[i].candidates[0].point)).toBe(true);
});

it('allows subpixel motion across uneven short intervals and preserves cuts, dropped and duplicate frames', () => {
  const times = Array.from({ length: 60 }, (_, i) => i * 4_200 + (i % 3) * 90);
  const input = times.map((timeUs, i) => ({
    ...sample(i, i === 25 ? [] : [{ x: 100 + 0.0002 * timeUs, y: 50 }]), timeUs: i === 34 ? times[33] : timeUs,
  }));
  const tracked = trackShuttleCandidates(input);
  expect(tracked.map((row) => row.segment)).toEqual(times.map((_, i) => [25, 34].includes(i) ? null : i < 34 ? 1 : 2));
  expect(trackShuttleCandidates(input.slice(0, 15)).every((row) => row.point === null)).toBe(true);
});

it('keeps the same motion gates in proportionally resized views', () => {
  const input = Array.from({ length: 7 }, (_, i) => sample(i, [{ x: 120 + 130 * i, y: 80 }]));
  expect(trackShuttleCandidates(input, 1920).every((row) => row.segment === 1)).toBe(true);
  expect(trackShuttleCandidates(input, 960).every((row) => row.segment === null)).toBe(true);
});

function sample(index: number, points: readonly Point[], offset: Point | null = fixed, cutBefore = false): ShuttleCandidateSample {
  return {
    frameId: `frame-${index}`, timeUs: index * 33_333, offset, cutBefore,
    candidates: points.map((point) => ({ point, strength: 90 })),
  };
}

it('keeps bounded bright court components in stable contrast order', () => {
  const width = 120;
  const height = 80;
  const previous = new Uint8Array(width * height).fill(40);
  const current = previous.slice();
  current[25 * width + 48] = 180;
  current[35 * width + 62] = 230;
  current[47 * width + 70] = 230;
  current[25 * width + 6] = 255;
  const corners = [{ x: 30, y: 72 }, { x: 96, y: 72 }, { x: 88, y: 22 }, { x: 40, y: 22 }];
  const pick = createMovingShuttleDetector(width, height, corners, 2);

  expect(pick(current, previous)).toEqual([
    { x: 62, y: 35, brightness: 190 }, { x: 70, y: 47, brightness: 190 },
  ]);
  expect(createMovingShuttleDetector(width, height, corners, 1)(current, previous)).toEqual([
    { x: 62, y: 35, brightness: 190 },
  ]);
  expect(pick(current, current)).toEqual([]);
});

it('confirms observed source points in aligned space and leaves competing positions unmeasured', () => {
  const input = [
    sample(0, [{ x: 50, y: 60 }]),
    sample(1, [{ x: 63, y: 59 }], { x: 5, y: -1 }),
    sample(2, [{ x: 64, y: 63 }], { x: -2, y: 3 }),
    sample(3, [{ x: 74, y: 60 }]),
    sample(4, [{ x: 78, y: 65 }, { x: 86, y: 65 }]),
    sample(5, [{ x: 90, y: 60 }]),
  ];
  expect(trackShuttleCandidates(input).map(({ frameId, point, segment }) => ({ frameId, point, segment }))).toEqual([
    ...input.slice(0, 4).map(({ frameId, candidates }) => ({ frameId, point: candidates[0].point, segment: 1 })),
    { frameId: 'frame-4', point: null, segment: null },
    { frameId: 'frame-5', point: input[5].candidates[0].point, segment: 1 },
  ]);
});

it('starts distinct segments after court loss and cuts and omits unconfirmed observations', () => {
  const moving = (start: number) => Array.from({ length: 4 }, (_, index) => sample(start + index, [{ x: 50 + index * 8, y: 60 }]));
  const input = [
    ...moving(0),
    sample(4, [{ x: 80, y: 60 }], null),
    ...moving(5),
    sample(9, [{ x: 81, y: 60 }], fixed, true),
    ...moving(10),
    sample(19, [{ x: 50, y: 60 }]),
    sample(20, [{ x: 58, y: 60 }]),
    sample(21, [{ x: 66, y: 60 }]),
  ];
  const tracked = trackShuttleCandidates(input);
  expect(tracked.map(({ segment }) => segment)).toEqual([
    1, 1, 1, 1, null, 2, 2, 2, 2, null, 3, 3, 3, 3, null, null, null,
  ]);
  expect(tracked[4]).toMatchObject({ offset: null, point: null });
  expect(tracked[9]).toMatchObject({ cutBefore: true, point: null });
  const stationary = trackShuttleCandidates(Array.from({ length: 10 }, (_, index) => sample(index, [{ x: 50, y: 60 }])));
  expect(stationary.every(({ point }) => point === null)).toBe(true);
});
