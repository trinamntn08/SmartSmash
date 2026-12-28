import { describe, expect, it, vi } from 'vitest';
import { activePlayAt, createActivePlayAccumulator, type PlayObservation } from '../../src/analysis/rally/active-play';
import { calibrateCourt } from '../../src/analysis/court/court-geometry';
import { createShuttleEvidence, type ShuttlePlayer } from '../../src/analysis/rally/shuttle-flight';
import { analyzeActivePlay, type ActivePlayRequest } from '../../src/analysis/rally/analyze-active-play';
import type { PresentationReviewMedia } from '../../src/media/contracts';
import type { PlayerAssets } from '../../src/analysis/players/player-assets';

function frame(timeUs: number, fields: Partial<PlayObservation> = {}): PlayObservation {
  return { timeUs, frameId: `frame-${timeUs}`, visibility: 'reviewable', ...fields };
}

describe('active-play timeline', () => {
  it('accumulates the supported portions at variable presentation timestamps and holds during breaks', () => {
    const analyzer = createActivePlayAccumulator();
    for (const timeUs of [0, 90_000, 160_000, 240_000, 350_000, 450_000, 550_000]) analyzer.observe(frame(timeUs));
    expect(activePlayAt(analyzer.snapshot(false, false), 500_000)).toEqual({ status: 'estimated', seconds: 0 });
    analyzer.observe(frame(650_000, { serve: ['Serve contact'] }));
    analyzer.observe(frame(720_000, { shuttle: true }));
    analyzer.observe(frame(813_000));
    analyzer.observe(frame(890_000, { shuttle: true }));
    expect(activePlayAt(analyzer.snapshot(false, false), 890_000)).toEqual({ status: 'uncertain', seconds: 0.07 });
    expect(activePlayAt(analyzer.snapshot(false, false), 945_000)).toEqual({ status: 'analyzing' });
    analyzer.observe(frame(974_000, { shuttle: true, dead: ['Landing'] }));
    analyzer.observe(frame(1_060_000));
    analyzer.observe(frame(1_140_000, { serve: ['Serve contact'] }));
    analyzer.observe(frame(1_238_000, { shuttle: true }));
    analyzer.observe(frame(1_310_000, { shuttle: true, dead: ['Landing'] }));
    const result = analyzer.snapshot(true, false);
    expect(result.intervals.map((rally) => rally.durationSeconds)).toEqual([0.154, 0.17]);
    expect(activePlayAt(result, 1_060_000)).toEqual({ status: 'uncertain', seconds: 0.154 });
    expect(activePlayAt(result, 1_200_000)).toEqual({ status: 'uncertain', seconds: 0.214 });
    expect(activePlayAt(result, 1_310_000)).toEqual({ status: 'uncertain', seconds: 0.324 });
    expect(result.intervals[0]).toMatchObject({ completeness: 'partial',
      start: { frameId: 'frame-650000' }, end: { frameId: 'frame-974000' },
      gaps: [{ startUs: 720_000, endUs: 890_000 }],
    });
    expect(analyzer.snapshot(true, true).intervals.every((rally) => rally.realDurationSeconds === null)).toBe(true);
    expect(activePlayAt(analyzer.snapshot(true, true), 1_310_000).status).toBe('unavailable');
  });

  it('reports partial boundaries and does not count across a cut', () => {
    const analyzer = createActivePlayAccumulator();
    analyzer.observe(frame(0, { shuttle: true }));
    analyzer.observe(frame(40_000, { shuttle: true }));
    analyzer.observe(frame(80_000, { visibility: 'cut' }));
    analyzer.observe(frame(120_000, { visibility: 'unresolved' }));
    analyzer.observe(frame(160_000, { shuttle: true }));
    analyzer.observe(frame(196_000, { shuttle: true }));
    const result = analyzer.snapshot(true, false);
    expect(result.intervals.map((rally) => [rally.completeness, rally.durationSeconds])).toEqual([
      ['partial', 0.04], ['partial', 0.036],
    ]);
    expect(result.gaps[0]).toMatchObject({ startUs: 40_000, endUs: 80_000 });
    expect(activePlayAt(result, 196_000)).toEqual({ status: 'uncertain', seconds: 0.076 });
  });

  it('withholds an estimate when only player motion suggests play', () => {
    const analyzer = createActivePlayAccumulator();
    for (let i = 0; i < 25; i++) analyzer.observe(frame(i * 35_000, { possiblePlay: true }));
    const snapshot = analyzer.snapshot(true, false);
    expect(snapshot.intervals).toEqual([]);
    expect(activePlayAt(snapshot, 840_000).status).toBe('unavailable');
  });
});

describe('shuttle image evidence', () => {
  it('passes the observed net floor to rally analysis, and defaults to the court midpoint without observations', async () => {
    const netValues: (number | undefined)[] = [];
    vi.stubGlobal('Worker', class {
      onmessage!: (event: unknown) => void;
      terminate() {}
      postMessage(request: ActivePlayRequest) {
        netValues.push(request.netY);
        this.onmessage({ data: { type: 'snapshot', analysis: createActivePlayAccumulator().snapshot(true, false) } });
      }
    });
    const corners = [{ x: 50, y: 220 }, { x: 270, y: 220 }, { x: 220, y: 100 }, { x: 100, y: 100 }] as const;
    const media = { geometry: { width: 320, height: 240 } } as PresentationReviewMedia;
    try {
      for (const netY of [7.05, undefined]) {
        await analyzeActivePlay(media, { status: 'detected', corners, netY, lines: [] },
          vi.fn(), new AbortController().signal, {} as PlayerAssets);
      }
      expect(netValues).toEqual([7.05, 6.7]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('breaks source-linked trails at cuts, gaps and different paths without changing earlier snapshots', () => {
    const play = createActivePlayAccumulator();
    const mark = (i: number, prev: number) => frame(i * 32_000, {
      shuttle: true, trace: { point: { x: 40 + i, y: 50 }, offset: { x: 2, y: -3 }, previousFrameId: 'frame-' + prev * 32_000 },
    });
    play.observe(mark(1, 0));
    play.observe(mark(2, 1));
    const progress = play.snapshot(false, false);
    play.observe(frame(96_000, { visibility: 'cut' }));
    play.observe(mark(4, 2));
    play.observe(mark(5, 4));
    play.observe(mark(6, 0));
    play.observe(mark(12, 6));
    const trail = play.snapshot(true, false).shuttle;
    expect(trail?.map((row) => row.segment)).toEqual([1, 1, null, 2, 2, 3, 4]);
    expect(trail?.[2]).toMatchObject({ timeUs: 96_000, cutBefore: true, offset: null, point: null });
    expect(progress.shuttle?.map((row) => row.segment)).toEqual([1, 1]);
  });

  it('requires a sustained player-associated trajectory and stops at the stationary landing spot', () => {
    const width = 320;
    const height = 240;
    const corners = [{ x: 50, y: 220 }, { x: 270, y: 220 }, { x: 220, y: 100 }, { x: 100, y: 100 }] as const;
    const analyzer = createActivePlayAccumulator();
    const vision = createShuttleEvidence(width, height, corners, calibrateCourt(corners)!,
      (timeUs) => timeUs === 792_000, analyzer.observe, { width: 640, height: 720 });
    const players: ShuttlePlayer[] = [{
      feet: { x: 110, y: 190 }, width: 22, height: 46, nearSide: true, stable: true, servicePosition: true,
    }];
    const points = [[128, 157], [136, 154], [144, 152], [152, 151], [160, 152], [168, 154], [176, 157],
      [185, 162], [194, 168], [203, 175], [211, 185]];
    for (let i = 0; i <= 52; i++) {
      const image = new Uint8Array(width * height).fill(45);
      const point = i === 9 ? [200, 100] : i >= 24 && i < 42 ? points[Math.min(points.length - 1, i - 24)] : null;
      if (point) {
        const [x, y] = point;
        for (let row = y - 1; row <= y + 1; row++) image.fill(222, row * width + x - 1, row * width + x + 2);
      }
      vision.observe(i * 33_000, `frame-${i}`, image, players, { x: i % 3, y: -1 });
    }
    vision.finish();
    const result = analyzer.snapshot(true, false);
    expect(result.intervals).toHaveLength(1);
    expect(result.intervals[0]).toMatchObject({
      completeness: 'complete', durationSeconds: 0.33,
      start: { timeUs: 792_000, frameId: 'frame-24', evidence: expect.arrayContaining(['Synchronized audio transient']) },
      end: { timeUs: 1_122_000, frameId: 'frame-34' },
    });
    expect(activePlayAt(result, 1_650_000)).toEqual({ status: 'estimated', seconds: 0.33 });
    expect(result.shuttle).toHaveLength(53);
    expect(result.shuttle?.filter(r => r.point)).toEqual(points.map(([x, y], i) => ({
      frameId: 'frame-' + (i + 24), timeUs: (i + 24) * 33_000, cutBefore: false, segment: 1,
      point: { x: 2 * x + i % 3, y: 3 * y - 1 }, offset: { x: i % 3, y: -1 },
    })));
  });
});
