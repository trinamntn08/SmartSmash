import { expect, it } from 'vitest';
import type { ShuttleTrackSample } from '../../src/analysis/flow/contracts';
import { activePlayAt } from '../../src/analysis/rally/active-play';
import { ralliesFromShuttleTrack } from '../../src/analysis/rally/flow-events';

it('keeps graph rally intervals partial on the presentation clock and leaves gaps between observed flights', () => {
  const rows: ShuttleTrackSample[] = [0, 0, 0, null, 1, 1, 1].map((segment, index) => ({
    frameId: `frame-${index}`, timeUs: index * 33_333, offset: { x: 0, y: 0 },
    point: segment === null ? null : { x: 20 + 4 * index, y: 25 }, cutBefore: index === 3, segment,
  }));
  const result = ralliesFromShuttleTrack(rows, []);
  expect(result.timeBasis).toBe('presentation-only');
  expect(result.intervals.map(({ start, end, completeness, realDurationSeconds }) => ({
    start: start.frameId, end: end.frameId, completeness, realDurationSeconds,
  }))).toEqual([
    { start: 'frame-0', end: 'frame-2', completeness: 'partial', realDurationSeconds: null },
    { start: 'frame-4', end: 'frame-6', completeness: 'partial', realDurationSeconds: null },
  ]);
  expect(result.contacts?.qualification).toBe('development');
  expect(activePlayAt(result, rows.at(-1)!.timeUs).status).toBe('unavailable');
});
