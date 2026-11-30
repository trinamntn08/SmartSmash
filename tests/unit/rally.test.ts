import { describe, expect, it } from 'vitest';
import type { IndexedFrame, Point, Quad } from '../../src/measurement/contracts';
import { analyzeRally, rallyFrame } from '../../src/analysis/rally/analyze-rally';
import type { RallyDraft } from '../../src/analysis/rally/analyze-rally';
import { calibrateCourt, doublesCourt } from '../../src/analysis/court/court-geometry';
import { buildCourtTracks, playerMovementAt } from '../../src/analysis/players/player-movement';
import type { GroundMark } from '../../src/analysis/players/player-movement';
import { analyzeStrokes, strokeMetricsAt } from '../../src/analysis/rally/stroke-metrics';

// Independent pinhole projection for a camera behind and to the side of the court.
function pixel(x: number, y: number): Point {
  const scale = 1 + 0.03 * y;
  return { x: (100 + 70 * x + 6 * y) / scale, y: (510 - 25 * y) / scale };
}

const { widthM, lengthM } = doublesCourt;
const courtCorners: Quad<Point> = [
  pixel(0, 0), pixel(widthM, 0), pixel(widthM, lengthM), pixel(0, lengthM),
];

const frames: IndexedFrame[] = Array.from({ length: 11 }, (_, ordinal) => ({
  id: String(ordinal), ordinal, ptsTicks: ordinal, dtsTicks: ordinal, durationTicks: 1,
  captureUs: 100_000 + 250_000 * ordinal, presentationUs: 1_000_000 * ordinal,
  sync: ordinal === 0, exposure: 'distinct', segmentId: 'verified', issues: [],
}));

function draft(marks: readonly GroundMark[] = []): RallyDraft {
  return {
    startFrameId: '1', endFrameId: '9', contactFrameIds: ['6', '2', '2', '0', '10', 'unknown'],
    courtCorners, players: [{ id: 'a', name: 'An', marks }],
  };
}

describe('rally analysis', () => {
  it('uses capture time and counts each in-range contact once as the playhead advances', () => {
    const analysis = analyzeStrokes(draft(), frames, []);
    expect(analysis.contacts.map(({ frame }) => frame.id)).toEqual(['2', '6']);
    expect(strokeMetricsAt(analysis, '0')).toMatchObject({ elapsedUs: null, strokeCount: null, speedKmh: null });
    expect(strokeMetricsAt(analysis, '1')).toMatchObject({ elapsedUs: 0, strokeCount: 0, speedKmh: null });
    expect(strokeMetricsAt(analysis, '5')).toMatchObject({ elapsedUs: 1_000_000, strokeCount: 1 });
    expect(strokeMetricsAt(analysis, '6')).toMatchObject({ elapsedUs: 1_250_000, strokeCount: 2 });
  });

  it('uses video time when presentation frames have no capture evidence', () => {
    const videoFrames = frames.map((frame) => ({
      ...frame, captureUs: null, segmentId: null, exposure: 'uncertain' as const,
      presentationUs: 100_000 * frame.ordinal,
    }));
    const marked = draft([
      { frameId: '1', pointPx: pixel(1, 1) },
      { frameId: '3', pointPx: pixel(4, 5) },
    ]);
    expect(analyzeRally(marked, videoFrames, []).range).toBeNull();
    const analysis = analyzeRally(marked, videoFrames, [], 'presentation');
    expect(rallyFrame(analysis, '2')).toMatchObject({ elapsedUs: 100_000, strokeCount: 1, speedKmh: null });
    expect(rallyFrame(analysis, '3').players[0].distanceM).toBeCloseTo(5, 8);
    expect(analysis.range?.start.captureUs).toBeNull();
  });

  it('rejects cross-segment, reversed, and unverified rally ranges', () => {
    const interrupted = frames.map((frame) => frame.id === '5' ? { ...frame, segmentId: 'other' } : frame);
    expect(analyzeRally(draft(), interrupted, []).range).toBeNull();
    const unverified = frames.map((frame) => frame.id === '9' ? { ...frame, captureUs: null } : frame);
    expect(analyzeRally(draft(), unverified, []).range).toBeNull();
    expect(analyzeRally({ ...draft(), startFrameId: '9', endFrameId: '1' }, frames, []).range).toBeNull();
  });

  it('recovers a five-metre diagonal and its halfway point from a perspective view', () => {
    const timedFrames = new Map([['start', { timeUs: 0 }], ['end', { timeUs: 500_000 }]]);
    const court = buildCourtTracks([{ id: 'a', name: 'An', marks: [
      { frameId: 'end', pointPx: pixel(4, 5) },
      { frameId: 'start', pointPx: pixel(1, 1) },
    ] }], timedFrames, courtCorners);
    const [halfway] = playerMovementAt(court, 0, 250_000);
    expect(halfway.pointM?.x).toBeCloseTo(2.5, 8);
    expect(halfway.pointM?.y).toBeCloseTo(3, 8);
    expect(halfway.pointPx?.x).toBeCloseTo(pixel(2.5, 3).x, 8);
    expect(halfway.pointPx?.y).toBeCloseTo(pixel(2.5, 3).y, 8);
    expect(halfway.distanceM).toBeCloseTo(2.5, 8);
    expect(halfway.coverage).toBe(1);
    expect(halfway.trailM).toHaveLength(1);
    expect(playerMovementAt(court, 0, 500_000)[0].distanceM).toBeCloseTo(5, 8);
    expect(playerMovementAt(court, 0, 750_000)[0]).toMatchObject({ pointPx: null, pointM: null });
  });

  it('keeps disjoint trails and excludes the unobserved time and distance', () => {
    const analysis = analyzeRally(draft([
      { frameId: '1', pointPx: pixel(1, 1) },
      { frameId: '2', pointPx: pixel(2, 1) },
      { frameId: '3', pointPx: null },
      { frameId: '4', pointPx: pixel(5, 5) },
      { frameId: '5', pointPx: pixel(5, 7) },
      { frameId: '9', pointPx: pixel(1, 1) },
    ]), frames, []);
    expect(rallyFrame(analysis, '3').players[0].pointM).toBeNull();
    expect(rallyFrame(analysis, '8').players[0].pointM).toBeNull();
    const [complete] = rallyFrame(analysis, '9').players;
    expect(complete.distanceM).toBeCloseTo(3, 8);
    expect(complete.coverage).toBe(0.25);
    expect(complete.trailM.map((trail) => trail.length)).toEqual([2, 2]);
  });

  it('uses corrected marks and leaves distance unavailable without a valid court fit', () => {
    const marks = [
      { frameId: '1', pointPx: pixel(1, 1) },
      { frameId: '2', pointPx: pixel(2, 1) },
      { frameId: '2', pointPx: pixel(3, 1) },
    ];
    expect(rallyFrame(analyzeRally(draft(marks), frames, []), '2').players[0].distanceM).toBeCloseTo(2, 8);
    const [nearLeft, nearRight, farRight, farLeft] = courtCorners;
    const crossed: Quad<Point> = [nearLeft, farRight, nearRight, farLeft];
    expect(calibrateCourt(crossed)).toBeNull();
    expect(rallyFrame(analyzeRally({ ...draft(marks), courtCorners: crossed }, frames, []), '2').players[0])
      .toMatchObject({ pointPx: pixel(3, 1), pointM: null, coverage: null, distanceM: null, trailM: [] });
  });
});
