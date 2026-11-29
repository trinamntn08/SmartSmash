import { describe, expect, it } from 'vitest';
import { multiplyMatrix3 } from '../../src/geometry/projective';
import fixture from '../fixtures/measurement-v1.json';
import type {
  CalibrationInput, CaptureMap, CorkMark, FrameIndex, Outcome, Pair, Point, Quad, ShotCandidate,
  ShotReview, SourceSample,
} from '../../src/measurement/contracts';
import { calibrate } from '../../src/measurement/geometry';
import { rankShots } from '../../src/measurement/ranking';
import { evaluateShot } from '../../src/measurement/shot';
import { indexFrames } from '../../src/measurement/timing';

const clip = { sourceSha256: 'a'.repeat(64), trackId: 1 };
const timeBase = { numerator: 1, denominator: 1_000_000 };
const landmarksPx = [{ x: 126, y: 240 }, { x: 467, y: 359 }];

interface Track {
  readonly impactBracketRelativeUs: readonly number[];
  readonly marks: readonly { readonly captureRelativeUs: number; readonly pointPx: Point }[];
  readonly extraSamples?: readonly { readonly timeUs: number; readonly exposure: SourceSample['exposure'] }[];
}

function pair<T>(values: readonly T[]): Pair<T> {
  return [values[0], values[1]];
}

function quad<T>(values: readonly T[]): Quad<T> {
  return [values[0], values[1], values[2], values[3]];
}

function requireValue<T>(result: Outcome<T>): T {
  if (!result.ok) {
    throw new Error(result.issue.code);
  }
  return result.value;
}

function requireMeasurement(review: ShotReview) {
  expect(review.measurement, JSON.stringify(review.issues)).not.toBeNull();
  return review.measurement!;
}

function makeGroup(
  tracks: readonly Track[] = [fixture.straight],
  options: {
    readonly tolerancePpm?: number;
    readonly radiusPx?: number;
    readonly relativeScaleTolerance?: Point;
    readonly cornerRadiusPx?: Quad<number>;
    readonly route?: CaptureMap['route'];
  } = {},
) {
  const times = new Map<number, SourceSample['exposure']>([[0, 'distinct']]);
  const originsUs = tracks.map((_, index) => 30_000 + index * 200_000);
  tracks.forEach((track, index) => {
    const origin = originsUs[index];
    for (const time of [-18_000, ...track.impactBracketRelativeUs, ...track.marks.map(({ captureRelativeUs }) => captureRelativeUs), 76_000]) {
      times.set(origin + time, 'distinct');
    }
    for (const sample of track.extraSamples ?? []) {
      times.set(origin + sample.timeUs, sample.exposure);
    }
  });
  const samples: SourceSample[] = [...times].sort(([left], [right]) => left - right)
    .map(([time, exposure], ordinal) => ({
      ordinal, ptsTicks: time, dtsTicks: time, durationTicks: 1,
      presentationUs: time + 1_000_000, exposure, sync: ordinal === 0,
    }));
  const map: CaptureMap = {
    schemaVersion: 1, clip, epoch: 'synthetic-fixture',
    route: options.route ?? 'synthetic',
    segments: [{
      id: 'continuous', evidenceId: 'fixture-times-v1',
      firstOrdinal: 0, lastOrdinal: samples.length - 1,
      ptsOriginTicks: 0, captureOriginUs: 0,
      rateNumerator: 1, rateDenominator: 1, tolerancePpm: options.tolerancePpm ?? 0,
    }],
  };
  const index = requireValue(indexFrames(clip, timeBase, samples, map));
  const frameId = (time: number) => index.frames.find(({ ptsTicks }) => ptsTicks === time)!.id;
  const calibrationInput: CalibrationInput = {
    id: 'fixture-calibration', revision: 1, sourceSha256: clip.sourceSha256,
    targetFrameId: frameId(0), framingId: 'fixture-framing',
    cornersPx: quad(fixture.calibration.orientedPixels),
    cornersM: quad(fixture.calibration.planeM),
    cornerRadiusPx: options.cornerRadiusPx ?? [0, 0, 0, 0],
    relativeScaleTolerance: options.relativeScaleTolerance ?? { x: 0, y: 0 },
    checkLength: {
      endpointsPx: pair(fixture.calibration.checkEndpointsPx),
      lengthM: fixture.calibration.checkLengthM,
      toleranceM: 0,
    },
    landmarksPx,
  };
  const calibration = requireValue(calibrate(calibrationInput));
  const candidates: ShotCandidate[] = tracks.map((track, position) => {
    const origin = originsUs[position];
    const marks: CorkMark[] = track.marks.map(({ captureRelativeUs, pointPx }) => ({
      frameId: frameId(origin + captureRelativeUs), pointPx, radiusPx: options.radiusPx ?? 0, status: 'usable',
    }));
    return {
      id: `shot-${position + 1}`, revision: 1, sourceSha256: clip.sourceSha256,
      calibrationId: calibrationInput.id, calibrationRevision: calibrationInput.revision,
      navigationFrameId: frameId(origin + track.impactBracketRelativeUs[0]),
      framing: { framingId: calibrationInput.framingId, nearShotPx: landmarksPx, endPx: landmarksPx },
      reviewState: 'reviewed', plane: 'assumed', trackStatus: 'consistent',
      impact: {
        beforeFrameId: frameId(origin + track.impactBracketRelativeUs[0]),
        afterFrameId: frameId(origin + track.impactBracketRelativeUs[1]),
        evidence: 'contact',
      },
      marks,
    };
  });
  return { candidates, calibration, index, frameId, originsUs };
}

function speedTrack(metresPerSecond: number, offsets = [10000, 18000, 26000, 34000, 42000, 50000]): Track {
  return {
    impactBracketRelativeUs: pair(fixture.straight.impactBracketRelativeUs),
    marks: offsets.map((captureRelativeUs) => ({
      captureRelativeUs,
      // The fixture's oriented image scale is 100 px per metre.
      pointPx: { x: 150 + metresPerSecond * captureRelativeUs / 10_000, y: 300 },
    })),
  };
}

function expectFailure(review: ShotReview, code: string) {
  expect(review.measurement).toBeNull();
  expect(review.issues).toContainEqual(expect.objectContaining({ code, severity: 'blocking' }));
}

describe('15–45 ms plane speed', () => {
  it.each([fixture.straight, fixture.bend])('matches the portable exact oracle for $expected.nominalKmh km/h', (track) => {
    const { candidates: [candidate], index, calibration, originsUs: [origin], frameId } = makeGroup([track]);
    const measurement = requireMeasurement(evaluateShot(candidate, index, calibration));
    expect(measurement.metricVersion).toBe(fixture.metricVersion);
    expect(measurement.impactUs).toBe(origin);
    expect(measurement.endpointUs).toEqual(track.expected.intervalRelativeUs.map((offset) => origin + offset));
    expect(Math.abs(measurement.nominalKmh - track.expected.nominalKmh)).toBeLessThan(track.expected.toleranceKmh);
    expect(measurement.pathM).toBeCloseTo(track.expected.pathM, 10);
    expect(measurement.chordM).toBeCloseTo(track.expected.chordM, 10);
    measurement.endpointM.forEach(({ x, y }, position) => {
      expect(x).toBeCloseTo(track.expected.endpointsM[position].x, 10);
      expect(y).toBeCloseTo(track.expected.endpointsM[position].y, 10);
    });
    expect(measurement.replay).toEqual({
      startFrameId: frameId(origin - 18_000),
      endFrameId: frameId(origin + 76_000),
    });
  });

  it('uses exact endpoint marks without lengthening the measured path', () => {
    const track = {
      ...speedTrack(60, [14000, 15000, 25000, 35000, 45000, 46000]),
      impactBracketRelativeUs: [-1, 1],
    };
    const { candidates: [candidate], index, calibration, originsUs: [origin], frameId } = makeGroup([track]);
    const measurement = requireMeasurement(evaluateShot(candidate, index, calibration));
    expect(measurement.nominalKmh).toBeCloseTo(216, 9);
    expect(measurement.supportingFrameIds).toEqual([15000, 25000, 35000, 45000].map((offset) => frameId(origin + offset)));
  });

  it('keeps equivalent capture-time scores when presentation is stretched or offset', () => {
    const { candidates: [candidate], index, calibration } = makeGroup();
    for (const rateDenominator of [4, 8]) {
      const map: CaptureMap = {
        ...index.map, segments: index.map.segments.map((segment) => ({
          ...segment, rateDenominator, ptsOriginTicks: 200,
        })),
      };
      const samples = index.frames.map((frame) => ({
        ...frame,
        ptsTicks: frame.ptsTicks * rateDenominator + 200,
        dtsTicks: frame.dtsTicks * rateDenominator + 200,
        presentationUs: frame.presentationUs * rateDenominator + 173,
      }));
      const remapped = requireValue(indexFrames(clip, timeBase, samples, map));
      const measured = requireMeasurement(evaluateShot(candidate, remapped, calibration));
      expect(measured.nominalKmh).toBeCloseTo(216, 9);
      expect(measured.impactUs).toBe(30_000);
    }
  });

  it('widens the modeled range for spatial, scale and capture-time error', () => {
    const baseline = makeGroup();
    const measured = requireMeasurement(evaluateShot(baseline.candidates[0], baseline.index, baseline.calibration));
    for (const options of [
      { radiusPx: 1 },
      { cornerRadiusPx: [1, 1, 1, 1] as const },
      { relativeScaleTolerance: { x: 0.01, y: 0 } },
      { tolerancePpm: 12_500 },
    ]) {
      const { candidates: [candidate], index, calibration } = makeGroup(undefined, options);
      const alternative = requireMeasurement(evaluateShot(candidate, index, calibration));
      expect(alternative.nominalKmh).toBeCloseTo(measured.nominalKmh, 9);
      expect(alternative.lowerKmh).toBeLessThan(measured.lowerKmh);
      expect(alternative.upperKmh).toBeGreaterThan(measured.upperKmh);
    }
  });

  it('sweeps impact uncertainty over a variable-speed path', () => {
    const marks = fixture.straight.marks.map(({ captureRelativeUs, pointPx }, i) => ({
      captureRelativeUs,
      pointPx: { ...pointPx, x: pointPx.x - i * i * 2 },
    }));
    const { candidates: [candidate], index, calibration } = makeGroup([{ ...fixture.straight, marks }]);
    const measured = requireMeasurement(evaluateShot(candidate, index, calibration));
    expect(measured.lowerKmh).toBeLessThan(measured.nominalKmh);
    expect(measured.upperKmh).toBeGreaterThan(measured.nominalKmh);
  });

  it('combines bounded depth and readout alternatives with the calibration and capture scenarios', () => {
    const { candidates: [candidate], index, calibration } = makeGroup(undefined, {
      relativeScaleTolerance: { x: 0.01, y: 0 },
    });
    const baseline = requireMeasurement(evaluateShot(candidate, index, calibration));
    const plane = multiplyMatrix3([1.04, 0, 0, 0, 1, 0, 0, 0, 1], calibration.homography);
    const readoutOffsetsUs = [{ [candidate.marks[2].frameId]: 1000 }];
    const varied = requireMeasurement(evaluateShot(candidate, index, calibration, {
      alternatePlanes: [plane], readoutOffsetsUs,
    }));
    expect(baseline.depth).toBe('unbounded');
    expect(varied.depth).toBe('bounded');
    expect(varied.upperKmh).toBeGreaterThan(baseline.upperKmh * 1.039);
    expect(varied.uncertainty).toEqual({ alternatePlanes: [plane], readoutOffsetsUs });
    expectFailure(evaluateShot(candidate, index, calibration, {
      readoutOffsetsUs: [{ [candidate.impact!.afterFrameId]: -10_000 }],
    }), 'invalid-impact-interval');
  });

  it('rejects a readout scenario that reverses unmarked exposure order', () => {
    const track = { ...fixture.straight, extraSamples: [{ timeUs: 22000, exposure: 'distinct' as const }] };
    const { candidates: [candidate], index, calibration, originsUs: [origin], frameId } = makeGroup([track]);
    expectFailure(evaluateShot(candidate, index, calibration, {
      readoutOffsetsUs: [{ [frameId(origin + 22000)]: 10_000 }],
    }), 'invalid-capture-order');
  });
});

describe('shot eligibility', () => {
  it('requires a distinct, defensible contact bracket', () => {
    const { candidates: [candidate], index, calibration, frameId } = makeGroup();
    for (const impact of [undefined, { ...candidate.impact!, evidence: 'ambiguous' } as const]) {
      expectFailure(evaluateShot({ ...candidate, impact }, index, calibration), 'impact-ambiguous');
    }
    expectFailure(evaluateShot({
      ...candidate, impact: { ...candidate.impact!, beforeFrameId: frameId(12000) },
    }, index, calibration), 'invalid-impact-interval');
  });

  it('blocks an unknown gap inside the measured content, while tolerating a known corrupt image', () => {
    const uncertain = makeGroup([{
      ...fixture.straight, extraSamples: [{ timeUs: 22000, exposure: 'uncertain' }],
    }]);
    const blocked = evaluateShot(uncertain.candidates[0], uncertain.index, uncertain.calibration);
    expect(blocked.measurement).toBeNull();
    expect(blocked.issues[0]).toMatchObject({ stage: 'timing', severity: 'blocking' });
    const corrupt = makeGroup([{
      ...fixture.straight, extraSamples: [{ timeUs: 22000, exposure: 'corrupt' }],
    }]);
    expect(requireMeasurement(evaluateShot(corrupt.candidates[0], corrupt.index, corrupt.calibration)).nominalKmh)
      .toBeCloseTo(216, 9);
  });

  it('permits a known 8.33 ms lost exposure and rejects a 16.67 ms mark gap', () => {
    const gapTrack = speedTrack(55, [10000, 14167, 18333, 26667, 30833, 35000, 39167, 43333, 47500, 51667]);
    const shortGap = makeGroup([gapTrack]);
    expect(requireMeasurement(evaluateShot(shortGap.candidates[0], shortGap.index, shortGap.calibration)).nominalKmh)
      .toBeCloseTo(198, 9);
    const longGap = makeGroup([speedTrack(55, [10000, 18333, 35000, 43333, 51667])]);
    expectFailure(evaluateShot(longGap.candidates[0], longGap.index, longGap.calibration), 'mark-gap-too-wide');
  });

  it('rejects nominal endpoint coverage that breaks under the impact bracket', () => {
    const { candidates: [candidate], index, calibration } = makeGroup([
      speedTrack(55, [12000, 20000, 28000, 36000, 44000, 50000]),
    ]);
    expectFailure(evaluateShot(candidate, index, calibration), 'window-uncovered');
  });

  it('rejects duplicate, obscured and insufficient track marks', () => {
    const group = makeGroup();
    const { candidates: [candidate], index, calibration } = group;
    expectFailure(evaluateShot({
      ...candidate, marks: [...candidate.marks, candidate.marks[0]],
    }, index, calibration), 'duplicate-mark');
    expectFailure(evaluateShot({
      ...candidate, marks: candidate.marks.slice(0, 3),
    }, index, calibration), 'insufficient-marks');
    expectFailure(evaluateShot({
      ...candidate, marks: candidate.marks.map((mark, i) => i === 2
        ? { ...mark, status: 'occluded', reason: 'Cork is hidden by the racket.' } : mark),
    }, index, calibration), 'mark-gap-too-wide');
    const duplicate = candidate.marks[2].frameId;
    const withDuplicate: FrameIndex = {
      ...index, frames: index.frames.map((frame) => frame.id === duplicate
        ? { ...frame, exposure: 'duplicate', captureUs: null } : frame),
    };
    expectFailure(evaluateShot(candidate, withDuplicate, calibration), 'mark-frame-unusable');
  });

  it('requires a compatible calibration and rejects out-of-plane or reversed motion', () => {
    const { candidates: [candidate], index, calibration } = makeGroup();
    expectFailure(evaluateShot({ ...candidate, calibrationRevision: 2 }, index, calibration), 'calibration-mismatch');
    expectFailure(evaluateShot({ ...candidate, plane: 'out-of-plane' }, index, calibration), 'out-of-plane');
    expectFailure(evaluateShot({ ...candidate, trackStatus: 'needs-remarking' }, index, calibration), 'inconsistent-track');
    expectFailure(evaluateShot({
      ...candidate,
      marks: candidate.marks.map((mark, i) => i === 2 ? { ...mark, pointPx: { x: 200, y: 300 } } : mark),
    }, index, calibration), 'track-reversal');
  });

  it('keeps zero-radius precision exclusive to synthetic fixtures', () => {
    const { candidates: [candidate], index, calibration } = makeGroup(undefined, { route: 'qualified' });
    expectFailure(evaluateShot(candidate, index, calibration), 'invalid-mark-precision');
  });
});

describe('ranking reviewed candidates', () => {
  it('selects and replays the fastest eligible shot, independently of input order', () => {
    const { candidates, index, calibration } = makeGroup(fixture.ranking.speedsMPerSecond.map((speed) => speedTrack(speed)));
    const reviews = candidates.map((candidate, i) =>
      evaluateShot(i === 3 ? { ...candidate, plane: 'out-of-plane' } : candidate, index, calibration));
    const result = rankShots(reviews);
    expect(result).toMatchObject({
      state: 'winner', reviewedCount: fixture.ranking.expectedReviewed, measurableCount: fixture.ranking.expectedMeasurable,
      sortedIds: fixture.ranking.expectedSortedIds, winnerId: 'shot-2', replayCandidateId: 'shot-2',
      replay: reviews[1].measurement?.replay,
    });
    expect(requireMeasurement(reviews[1]).nominalKmh).toBeCloseTo(fixture.ranking.expectedWinnerKmh, 9);
    expect(rankShots([...reviews].reverse())).toEqual(result);
  });

  it('withholds a winner for 216 vs 219.6 km/h and labels the replay through result state', () => {
    const { candidates, index, calibration } = makeGroup(fixture.ranking.closeSpeedsMPerSecond.map((speed) => speedTrack(speed)));
    const reviews = candidates.map((candidate) => evaluateShot(candidate, index, calibration));
    reviews.forEach((review, i) => expect(requireMeasurement(review).nominalKmh)
      .toBeCloseTo(fixture.ranking.closeExpectedKmh[i], 9));
    expect(rankShots(reviews)).toMatchObject({
      state: 'close', winnerId: null, unresolvedIds: ['shot-2', 'shot-1'], replayCandidateId: 'shot-2',
    });
  });

  it('leaves equal, overlapping, or exactly threshold-separated contenders unresolved', () => {
    const { candidates, index, calibration } = makeGroup([speedTrack(55), speedTrack(50)]);
    const reviewed = candidates.map((candidate) => evaluateShot(candidate, index, calibration));
    const update = (review: ShotReview, nominalKmh: number, lowerKmh = nominalKmh, upperKmh = nominalKmh): ShotReview => ({
      ...review, measurement: { ...requireMeasurement(review), nominalKmh, lowerKmh, upperKmh },
    });
    expect(rankShots([update(reviewed[0], 200), update(reviewed[1], 200)])).toMatchObject({
      state: 'close', winnerId: null, sortedIds: ['shot-1', 'shot-2'],
    });
    expect(rankShots([update(reviewed[0], 200), update(reviewed[1], 194)])).toMatchObject({ state: 'close', winnerId: null });
    expect(rankShots([update(reviewed[0], 200, 195), update(reviewed[1], 180, 170, 195)])).toMatchObject({ state: 'close', winnerId: null });
  });

  it('reports sole and zero eligible shots, counts retries once, and removes superseded scores', () => {
    const { candidates: [first, second], calibration, index } = makeGroup([speedTrack(60), speedTrack(50)]);
    const reviewed = evaluateShot(first, index, calibration);
    const skipped = evaluateShot({ ...second, reviewState: 'skipped' }, index, calibration);
    expect(rankShots([reviewed, reviewed, skipped])).toMatchObject({
      state: 'single', reviewedCount: 2, measurableCount: 1, winnerId: first.id, replay: reviewed.measurement?.replay,
    });
    const correction = evaluateShot({ ...first, reviewState: 'unfinished', revision: 2 }, index, calibration);
    expect(rankShots([reviewed, skipped, correction])).toMatchObject({
      state: 'none', reviewedCount: 1, measurableCount: 0, unfinishedCount: 1, winnerId: null, replay: null,
      inputRevisions: [{ candidateId: first.id, revision: 2 }, { candidateId: second.id, revision: 1 }],
    });
    expect(rankShots([skipped])).toMatchObject({
      state: 'none', reviewedCount: 1, measurableCount: 0, winnerId: null, replay: null,
    });
  });

  it('blocks a winner when reviewed estimates use different depth assumptions', () => {
    const { candidates: [first, second], calibration, index } = makeGroup([speedTrack(65), speedTrack(50)]);
    const bounded = evaluateShot(first, index, calibration, { alternatePlanes: [calibration.homography] });
    const unbounded = evaluateShot(second, index, calibration);
    expect(requireMeasurement(bounded).depth).toBe('bounded');
    expect(requireMeasurement(unbounded).depth).toBe('unbounded');
    expect(rankShots([bounded, unbounded])).toMatchObject({
      state: 'none', winnerId: null, replay: null, issues: expect.arrayContaining([
        expect.objectContaining({ code: 'incompatible-measurements', severity: 'blocking' }),
      ]),
    });
  });
});
