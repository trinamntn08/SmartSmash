import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../../src/measurement/contracts';
import type { CalibrationInput, CaptureMap, Point, ShotCandidate, SourceSample } from '../../src/measurement/contracts';
import { calibrate } from '../../src/measurement/geometry';
import { rankShots } from '../../src/measurement/ranking';
import { evaluateShot } from '../../src/measurement/shot';
import { indexFrames } from '../../src/measurement/timing';

const clip = { sourceSha256: 'a'.repeat(64), trackId: 17 };
const captureTimesUs = [-4_000, 4_000, 10_000, 18_000, 26_000, 34_000, 42_000, 50_000];
const nominalPx = (timeUs: number): Point => ({ x: 150 + 0.006 * timeUs, y: 300 });

function measure(slowdown: number, uncoveredOrdinal?: number) {
  const ptsOriginTicks = 312_000;
  const samples: SourceSample[] = captureTimesUs.map((captureUs, ordinal) => ({
    ordinal,
    ptsTicks: ptsOriginTicks + (captureUs + 4_000) * slowdown,
    dtsTicks: ptsOriginTicks + ordinal * 1_000,
    durationTicks: 1_000,
    presentationUs: 57_000 + (captureUs + 4_000) * slowdown,
    sync: ordinal === 0,
    exposure: 'distinct',
  }));
  const map: CaptureMap = {
    schemaVersion: SCHEMA_VERSION,
    clip,
    route: 'synthetic',
    epoch: 'first-sample',
    segments: [{
      id: 'synthetic-window',
      firstOrdinal: 0,
      lastOrdinal: uncoveredOrdinal === undefined ? samples.length - 1 : uncoveredOrdinal - 1,
      ptsOriginTicks,
      captureOriginUs: 0,
      rateNumerator: 1,
      rateDenominator: slowdown,
      tolerancePpm: 0,
      evidenceId: 'independent-linear-motion',
    }],
  };
  const index = indexFrames(clip, { numerator: 1, denominator: 1_000_000 }, samples, map);
  if (!index.ok) throw new Error(index.issue.message);
  const [before, after, ...flight] = index.value.frames;
  const calibrationInput: CalibrationInput = {
    id: 'target',
    revision: 1,
    sourceSha256: clip.sourceSha256,
    targetFrameId: before.id,
    framingId: 'fixed',
    cornersPx: [{ x: 100, y: 400 }, { x: 500, y: 400 }, { x: 500, y: 200 }, { x: 100, y: 200 }],
    cornersM: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }],
    cornerRadiusPx: [0, 0, 0, 0],
    relativeScaleTolerance: { x: 0, y: 0 },
    checkLength: { endpointsPx: [{ x: 200, y: 330 }, { x: 400, y: 330 }], lengthM: 2, toleranceM: 0 },
    landmarksPx: [{ x: 110, y: 390 }, { x: 490, y: 215 }],
  };
  const calibration = calibrate(calibrationInput);
  if (!calibration.ok) throw new Error(calibration.issue.message);
  const candidate: ShotCandidate = {
    id: 'strike-a',
    revision: 1,
    sourceSha256: clip.sourceSha256,
    calibrationId: calibrationInput.id,
    calibrationRevision: calibrationInput.revision,
    navigationFrameId: before.id,
    reviewState: 'reviewed',
    impact: { beforeFrameId: before.id, afterFrameId: after.id, evidence: 'departure' },
    marks: flight.map((frame, position) => ({
      frameId: frame.id,
      pointPx: nominalPx(captureTimesUs[position + 2]),
      radiusPx: 0,
      status: 'usable',
    })),
    framing: {
      framingId: 'fixed',
      nearShotPx: calibrationInput.landmarksPx,
      endPx: calibrationInput.landmarksPx,
    },
    plane: 'assumed',
    trackStatus: 'consistent',
  };
  const review = evaluateShot(candidate, index.value, calibration.value);
  return { review, ranking: rankShots([review]) };
}

describe('source samples to a published measurement', () => {
  it.each([1, 4, 8])('preserves 216 km/h under a verified %d× presentation', (slowdown) => {
    const { review, ranking } = measure(slowdown);
    expect(review.issues.filter((issue) => issue.severity === 'blocking')).toEqual([]);
    expect(review.measurement?.nominalKmh).toBeCloseTo(216, 6);
    expect(review.measurement?.impactUs).toBe(4_000);
    expect(review.measurement?.endpointUs).toEqual([19_000, 49_000]);
    expect(ranking).toMatchObject({
      state: 'single', winnerId: 'strike-a', replayCandidateId: 'strike-a', measurableCount: 1,
    });
    expect(ranking.replay).toEqual(review.measurement?.replay);
  });

  it('counts a reviewed strike with an uncovered supporting frame but blocks its score and replay', () => {
    const { review, ranking } = measure(8, 7);
    expect(review.measurement).toBeNull();
    expect(review.issues.some((issue) => issue.stage === 'timing' && issue.severity === 'blocking')).toBe(true);
    expect(ranking).toMatchObject({ state: 'none', reviewedCount: 1, measurableCount: 0, replay: null });
  });
});
