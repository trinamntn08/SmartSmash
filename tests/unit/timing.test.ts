import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/timing-v1.json';
import { SCHEMA_VERSION } from '../../src/measurement/contracts';
import type { CaptureMap, CaptureSegment, FrameIndex, Outcome, SourceSample } from '../../src/measurement/contracts';
import {
  contactInterval, contactSegment, findFrame, indexFrames, isMeasurementFrame, mapCaptureUs, sourceFrameId,
} from '../../src/measurement/timing';

const clip = { sourceSha256: 'a'.repeat(64), trackId: 7 };
const sampleDuration = 1000;

function segment(overrides: Partial<CaptureSegment> = {}): CaptureSegment {
  return {
    id: 'checked-range',
    evidenceId: 'timing-fixture-v1',
    firstOrdinal: 0,
    lastOrdinal: 100,
    ptsOriginTicks: 0,
    captureOriginUs: 0,
    rateNumerator: 1,
    rateDenominator: 8,
    tolerancePpm: 0,
    ...overrides,
  };
}

function captureMap(segments: readonly CaptureSegment[] = [segment()]): CaptureMap {
  return {
    schemaVersion: SCHEMA_VERSION,
    clip,
    route: 'synthetic',
    epoch: 'fixture start',
    segments,
  };
}

function sample(ordinal: number, overrides: Partial<SourceSample> = {}): SourceSample {
  return {
    ordinal,
    ptsTicks: ordinal * sampleDuration,
    dtsTicks: ordinal * sampleDuration,
    durationTicks: sampleDuration,
    presentationUs: Math.round(ordinal * 100_000 / 3),
    sync: ordinal === 0,
    exposure: 'distinct',
    ...overrides,
  };
}

function indexed(samples: readonly SourceSample[], map = captureMap()): Outcome<FrameIndex> {
  return indexFrames(clip, fixture.trackTimeBase, samples, map);
}

function value(result: Outcome<FrameIndex>): FrameIndex {
  if (!result.ok) throw new Error(result.issue.message);
  return result.value;
}

describe('capture-time indexing', () => {
  it('qualifies distinct frames and contact brackets wholly inside a verified range', () => {
    const { frames } = value(indexed([sample(0), sample(1), sample(2)]));
    const [before, middle, after] = frames;
    expect(isMeasurementFrame(before)).toBe(true);
    expect(isMeasurementFrame({ ...middle, exposure: 'duplicate' })).toBe(false);
    expect(contactInterval(0, 10_000)).toEqual([0, 10_000]);
    expect(contactInterval(0, 10_001)).toBeNull();
    expect(contactSegment(frames, 0, 2)).toBe(segment().id);
    expect(contactSegment([before, { ...middle, segmentId: 'another-range' }, after], 0, 2)).toBeNull();
    const blocking = { stage: 'timing', severity: 'blocking', code: 'timing-gap', message: 'Interrupted capture' } as const;
    expect(isMeasurementFrame({ ...middle, issues: [blocking] })).toBe(false);
    expect(contactSegment([before, { ...middle, issues: [blocking] }, after], 0, 2)).toBeNull();
  });

  it.each([
    { divisor: 4, expected: fixture.expected4xCaptureUs },
    { divisor: 8, expected: fixture.expected8xCaptureUs },
  ])('retains B-frame identity and nonzero origins in a verified $divisor× stretch', ({ divisor, expected }) => {
    expect(fixture.schemaVersion).toBe(SCHEMA_VERSION);
    const samples = fixture.samples as SourceSample[];
    const index = value(indexed(samples, captureMap([segment({
      rateDenominator: divisor,
      ptsOriginTicks: fixture.ptsOriginTicks,
      captureOriginUs: fixture.captureOriginUs,
    })])));

    expect(index.frames.map((frame) => frame.ordinal)).toEqual(fixture.expectedOrdinals);
    expect(index.frames.map((frame) => frame.captureUs)).toEqual(expected);
    expect(index.frames.map((frame) => frame.presentationUs)).toEqual([450000, 483333, 516667, 616667]);
    expect(findFrame(index, sourceFrameId(clip, 11))).toMatchObject({
      id: `${clip.sourceSha256}:7:11`,
      ptsTicks: 11000,
      dtsTicks: 9000,
      presentationUs: 516667,
    });
  });

  it('applies equivalent real-time and stretched rates independently of playback offsets', () => {
    const sampleClocks = [0, 125, 250, 375].map((tick, index) => sample(index, {
      ptsTicks: tick,
      dtsTicks: tick,
      presentationUs: Math.round(tick * 100 / 3),
      durationTicks: 125,
    }));
    const realTime = value(indexed(sampleClocks, captureMap([segment({ rateDenominator: 1 })])));
    const stretched = value(indexed([sample(0), sample(1), sample(2), sample(3)].map((frame) => ({
      ...frame,
      presentationUs: frame.presentationUs + 230_000,
    }))));
    expect(stretched.frames.map((frame) => frame.captureUs)).toEqual([0, 4167, 8333, 12500]);
    expect(stretched.frames.map((frame) => frame.captureUs)).toEqual(realTime.frames.map((frame) => frame.captureUs));
  });

  it('perturbs verified timing about its capture origin with an exact rational slope', () => {
    const index = value(indexed([sample(0), sample(1), sample(2)], captureMap([segment({
      ptsOriginTicks: 1000,
      captureOriginUs: 25,
      tolerancePpm: 10_000,
    })])));
    expect(index.frames.map((frame) => mapCaptureUs(frame, index, -1))).toEqual([-4100, 25, 4150]);
    expect(index.frames.map((frame) => mapCaptureUs(frame, index))).toEqual([-4142, 25, 4192]);
    expect(index.frames.map((frame) => mapCaptureUs(frame, index, 1))).toEqual([-4183, 25, 4233]);
  });

  it('rounds a half microsecond only after exact arithmetic on large signed track ticks', () => {
    const map = captureMap([segment({
      ptsOriginTicks: Number.MIN_SAFE_INTEGER,
      rateDenominator: 2,
    })]);
    const index = value(indexFrames(clip, { numerator: 1, denominator: 1_000_000 }, [
      sample(0, { ptsTicks: Number.MAX_SAFE_INTEGER - 1 }),
    ], map));
    expect(index.frames[0].captureUs).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('preserves the gap left by a lost exposure at either verified cadence', () => {
    const samples = [sample(0), sample(1), sample(2, { ptsTicks: 3000 })];
    const times = (divisor: number) => value(indexed(samples, captureMap([segment({ rateDenominator: divisor })])))
      .frames.map((frame) => frame.captureUs);
    expect(times(8)).toEqual([0, 4167, 12500]);
    expect(times(4)).toEqual([0, 8333, 25000]);
  });

  it('excludes known repeats and corrupt pixels while preserving the distinct clock', () => {
    const index = value(indexed([
      sample(0),
      sample(1, { exposure: 'duplicate', duplicateOfOrdinal: 0 }),
      sample(2, { exposure: 'corrupt' }),
      sample(3),
    ]));
    expect(index.frames.map((frame) => frame.captureUs)).toEqual([0, null, null, 12500]);
    expect(index.frames.map((frame) => frame.segmentId)).toEqual(Array(4).fill('checked-range'));
    expect(index.frames[1].issues).toMatchObject([{ code: 'timing-duplicate-exposure', severity: 'warning' }]);
    expect(index.frames[2].issues).toMatchObject([{ code: 'timing-unusable-image', severity: 'warning' }]);
    expect(mapCaptureUs(index.frames[1], index, 1)).toBeNull();
  });

  it('blocks samples whose raw or rounded playback timestamps collide', () => {
    const index = value(indexed([
      sample(0),
      sample(1, { ptsTicks: 0 }),
      sample(2),
      sample(3, { presentationUs: 66667 }),
      sample(4),
    ]));
    expect(index.frames.map((frame) => frame.captureUs)).toEqual([null, null, null, null, 16667]);
    expect(index.frames.slice(0, 4).every((frame) =>
      frame.issues[0]?.severity === 'blocking' && frame.issues[0]?.code === 'timing-ambiguous-sample',
    )).toBe(true);
  });

  it('blocks an unverified repeated exposure or exposure of uncertain origin', () => {
    const index = value(indexed([
      sample(0),
      sample(1, { exposure: 'duplicate', duplicateOfOrdinal: 2 }),
      sample(2),
      sample(3, { exposure: 'uncertain' }),
    ]));
    expect(index.frames.map((frame) => frame.captureUs)).toEqual([0, null, 8333, null]);
    expect(index.frames[1].issues).toMatchObject([{ code: 'timing-unverified-duplicate', severity: 'blocking' }]);
    expect(index.frames[3].issues).toMatchObject([{ code: 'timing-uncertain-exposure', severity: 'blocking' }]);
  });

  it('preserves verified pieces around uncovered ranges and identifies where the segment changes', () => {
    const map = captureMap([
      segment({ id: 'second', firstOrdinal: 3, ptsOriginTicks: 3000, captureOriginUs: 31000 }),
      segment({ id: 'first', lastOrdinal: 1 }),
    ]);
    const index = value(indexed([sample(0), sample(1), sample(2), sample(3)], map));
    expect(index.frames.map((frame) => [frame.segmentId, frame.captureUs])).toEqual([
      ['first', 0], ['first', 4167], [null, null], ['second', 31000],
    ]);
    expect(index.frames[2].issues).toMatchObject([{ code: 'timing-unmapped-sample', severity: 'blocking' }]);
  });

  it('blocks reversed capture times in presentation order and retains frames beyond the reversal', () => {
    const index = value(indexed([
      sample(0), sample(1, { ptsTicks: 2000 }), sample(2, { ptsTicks: 1000 }), sample(3),
    ]));
    expect(index.frames.map((frame) => frame.captureUs)).toEqual([0, null, null, 12500]);
    expect(index.frames[1].issues).toMatchObject([{ code: 'timing-nonmonotonic-capture', severity: 'blocking' }]);
    expect(index.frames[2].issues).toMatchObject([{ code: 'timing-nonmonotonic-capture', severity: 'blocking' }]);
  });

  it('cannot measure a clip from an empty map even when its playback looks regular', () => {
    const index = value(indexed([sample(0), sample(1), sample(2)], captureMap([])));
    expect(index.frames.every((frame) => frame.captureUs === null)).toBe(true);
    expect(index.frames.every((frame) => frame.issues[0]?.code === 'timing-unmapped-sample')).toBe(true);
  });

  it('rejects maps from a different original or track and segments without evidence or a valid slope', () => {
    const map = captureMap();
    expect(indexed([sample(0)], { ...map, clip: { ...clip, sourceSha256: 'c'.repeat(64) } }))
      .toMatchObject({ ok: false, issue: { code: 'timing-invalid-map' } });
    expect(indexed([sample(0)], { ...map, clip: { ...clip, trackId: 3 } }))
      .toMatchObject({ ok: false, issue: { code: 'timing-invalid-map' } });
    expect(indexed([sample(0)], captureMap([segment({ evidenceId: ' ' })])))
      .toMatchObject({ ok: false, issue: { code: 'timing-invalid-segment' } });
    expect(indexed([sample(0)], captureMap([segment({ rateDenominator: 0 })])))
      .toMatchObject({ ok: false, issue: { code: 'timing-invalid-segment' } });
    expect(indexed([sample(0)], captureMap([segment({ tolerancePpm: 1_000_000 })])))
      .toMatchObject({ ok: false, issue: { code: 'timing-invalid-segment' } });
    expect(indexed([sample(0)], captureMap([segment(), segment({ id: 'overlapping' })])))
      .toMatchObject({ ok: false, issue: { code: 'timing-overlapping-segments' } });
  });

  it('rejects track metadata that would make a source ordinal ambiguous', () => {
    expect(indexed([sample(0), sample(0)])).toMatchObject({
      ok: false, issue: { code: 'timing-invalid-decode-order' },
    });
    expect(indexed([sample(0), sample(1, { dtsTicks: -1 })])).toMatchObject({
      ok: false, issue: { code: 'timing-invalid-decode-order' },
    });
  });
});
