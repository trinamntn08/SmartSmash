import { expect, it } from 'vitest';
import type { IndexedFrame } from '../../src/measurement/contracts';
import { selectAvcFrames } from '../../src/media/scan-avc';

it('keeps the first frame at or after each presentation-time grid point and the exact final frame', () => {
  const frames: IndexedFrame[] = [40_000, 73_333, 139_998, 146_000, 310_001, 430_000, 435_000]
    .map((presentationUs, index) => ({
      id: `frame-${index}`, ordinal: [1, 3, 2, 5, 6, 4, 7][index], presentationUs,
      ptsTicks: presentationUs, dtsTicks: index, durationTicks: 1, sync: index === 0,
      exposure: 'uncertain', captureUs: null, segmentId: null, issues: [],
    }));

  expect(selectAvcFrames(frames, 100_000)).toEqual([frames[0], frames[3], frames[4], frames[5], frames[6]]);
  expect(selectAvcFrames([frames[0]], 100_000)).toEqual([frames[0]]);
  expect(() => selectAvcFrames(frames, 0)).toThrow(RangeError);
});
