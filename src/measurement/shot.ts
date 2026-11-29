import { invertMatrix3, multiplyMatrix3 } from '../geometry/projective';
import { METRIC_VERSION, SENSITIVITY_VERSION } from './contracts';
import type {
  Calibration, CorkMark, FrameIndex, IndexedFrame, Matrix3, Outcome, Pair,
  QualityIssue, ReplayBounds, ShotCandidate, ShotReview, ShotUncertainty,
} from './contracts';
import { calibrationScenarios, checkFraming, projectCorkMarks } from './geometry';
import { findMeasurementWindow, measureFlightPath, speedKmhFromPathM, WINDOW_END_US, WINDOW_START_US } from './speed';
import type { TimedFlightSample } from './speed';
import { blocksCaptureRange, contactInterval, isMeasurementFrame, mapCaptureUs } from './timing';
import type { MeasurementFrame } from './timing';

export { WINDOW_END_US, WINDOW_START_US } from './speed';

const MIN_MARKS = 4;

type SampleTime = (frame: MeasurementFrame) => number | null;

interface ResolvedMark {
  readonly mark: CorkMark;
  readonly frame: MeasurementFrame;
}

interface TimedMark extends TimedFlightSample {
  readonly mark: CorkMark;
  readonly presentationUs: number;
}

interface TimedTrack {
  readonly impact: Pair<number>;
  readonly marks: readonly TimedMark[];
}

function issue(
  stage: QualityIssue['stage'], code: string, message: string, frameId?: string,
): QualityIssue {
  return { stage, code, message, severity: 'blocking', frameId };
}

function failure<T>(qualityIssue: QualityIssue): Outcome<T> {
  return { ok: false, issue: qualityIssue };
}

function resolveMarks(
  candidate: ShotCandidate, framesById: ReadonlyMap<string, IndexedFrame>, after: MeasurementFrame, synthetic: boolean,
): Outcome<ResolvedMark[]> {
  const resolved: ResolvedMark[] = [];
  const seen = new Set<string>();
  for (const mark of candidate.marks) {
    if (mark.status !== 'usable') {
      if (!mark.reason?.trim()) {
        return failure(issue('tracking', 'mark-exclusion-reason-required', 'Record why the cork mark was excluded.', mark.frameId));
      }
      continue;
    }
    const frame = framesById.get(mark.frameId);
    if (!frame || !isMeasurementFrame(frame)) {
      return failure(frame?.issues.find(({ severity }) => severity === 'blocking') ??
        issue('tracking', 'mark-frame-unusable', 'Mark the cork on a distinct, usable decoded frame.', mark.frameId));
    }
    if (frame.segmentId !== after.segmentId || frame.captureUs < after.captureUs) {
      return failure(issue('timing', 'mark-outside-capture-range', 'Mark the outgoing cork within the verified range for this strike.', mark.frameId));
    }
    if (seen.has(mark.frameId)) {
      return failure(issue('tracking', 'duplicate-mark', 'Keep one cork mark per distinct exposure.', mark.frameId));
    }
    const idealPoint = synthetic && mark.radiusPx === 0;
    if (!Number.isFinite(mark.radiusPx) || (!idealPoint && mark.radiusPx < 1)) {
      return failure(issue('tracking', 'invalid-mark-precision', 'Choose a plausible cork mark error of at least one source pixel.', mark.frameId));
    }
    seen.add(mark.frameId);
    resolved.push({ mark, frame });
  }
  resolved.sort((left, right) => left.frame.presentationUs - right.frame.presentationUs);
  if (resolved.length < MIN_MARKS) {
    return failure(issue('tracking', 'insufficient-marks', 'Mark the centre of the cork on at least four usable exposures.'));
  }
  return { ok: true, value: resolved };
}

function sampleClock(
  index: FrameIndex,
  direction: -1 | 0 | 1, offsets: Readonly<Record<string, number>>,
): SampleTime {
  return (frame) => {
    const mapped = mapCaptureUs(frame, index, direction);
    const offset = offsets[frame.id] ?? 0;
    if (mapped === null || !Number.isSafeInteger(offset) || !Number.isSafeInteger(mapped + offset)) {
      return null;
    }
    return mapped + offset;
  };
}

function timedTrack(
  before: MeasurementFrame, after: MeasurementFrame, marks: readonly ResolvedMark[], sampleTime: SampleTime,
): Outcome<TimedTrack> {
  const impact = contactInterval(sampleTime(before), sampleTime(after));
  if (!impact) {
    return failure(issue('impact', 'invalid-impact-interval', 'Choose a defensible contact bracket of at most 10 ms.', after.id));
  }
  let previous = impact[1];
  const timed: TimedMark[] = [];
  for (const resolved of marks) {
    const timeUs = sampleTime(resolved.frame);
    if (timeUs === null || (resolved.frame.id !== after.id && timeUs <= previous)) {
      return failure(issue('timing', 'invalid-capture-order', 'Verify distinct capture times and row timing across the shot.', resolved.frame.id));
    }
    previous = timeUs;
    timed.push({ mark: resolved.mark, frameId: resolved.frame.id, presentationUs: resolved.frame.presentationUs, timeUs });
  }
  return { ok: true, value: { impact, marks: timed } };
}

function impactCases(track: TimedTrack): Set<number> {
  const [before, after] = track.impact;
  const cases = new Set([before, after, before + (after - before) / 2]);
  for (const { timeUs } of track.marks) {
    for (const windowOffset of [WINDOW_START_US, WINDOW_END_US]) {
      const contactUs = timeUs - windowOffset;
      if (contactUs > before && contactUs < after) {
        cases.add(contactUs);
      }
    }
  }
  return cases;
}

function validateChronology(
  frames: readonly IndexedFrame[], segmentId: string, clocks: readonly SampleTime[],
): QualityIssue | null {
  const usable: MeasurementFrame[] = [];
  for (const frame of frames) {
    if (blocksCaptureRange(frame, segmentId)) {
      return frame.issues.find(({ stage, severity }) => stage === 'timing' && severity === 'blocking') ??
        issue('timing', 'interrupted-capture-range', 'Use a strike wholly within one verified capture range.', frame.id);
    }
    if (isMeasurementFrame(frame)) {
      usable.push(frame);
    }
  }
  for (const sampleTime of clocks) {
    let previous = -Infinity;
    for (const frame of usable) {
      const time = sampleTime(frame);
      if (time === null || time <= previous) {
        return issue('timing', 'invalid-capture-order', 'Verify distinct capture times and row timing across the shot.', frame.id);
      }
      previous = time;
    }
  }
  return null;
}

function replayBounds(index: FrameIndex, impactUs: number, before: MeasurementFrame, after: MeasurementFrame): ReplayBounds {
  let start = before;
  let end = after;
  for (let position = index.frames.indexOf(before) - 1; position >= 0; position -= 1) {
    const frame = index.frames[position];
    if (blocksCaptureRange(frame, before.segmentId)) {
      break;
    }
    if (isMeasurementFrame(frame)) {
      if (frame.captureUs < impactUs - 20_000) {
        break;
      }
      start = frame;
    }
  }
  for (let position = index.frames.indexOf(after) + 1; position < index.frames.length; position += 1) {
    const frame = index.frames[position];
    if (blocksCaptureRange(frame, after.segmentId)) {
      break;
    }
    if (isMeasurementFrame(frame)) {
      if (frame.captureUs > impactUs + 80_000) {
        break;
      }
      end = frame;
    }
  }
  return { startFrameId: start.id, endFrameId: end.id };
}

export function evaluateShot(
  candidate: ShotCandidate, index: FrameIndex, calibration: Calibration, uncertainty: ShotUncertainty = {},
): ShotReview {
  const excluded = (qualityIssue: QualityIssue): ShotReview => ({ candidate, measurement: null, issues: [qualityIssue] });
  if (candidate.reviewState === 'unfinished') {
    return { candidate, measurement: null, issues: [] };
  }
  if (candidate.reviewState === 'skipped') {
    return excluded(issue('tracking', 'candidate-skipped', candidate.skipReason?.trim() || 'Shot skipped during review.'));
  }
  if (candidate.sourceSha256 !== index.clip.sourceSha256 ||
      candidate.sourceSha256 !== calibration.input.sourceSha256 ||
      candidate.calibrationId !== calibration.input.id ||
      candidate.calibrationRevision !== calibration.input.revision) {
    return excluded(issue('geometry', 'calibration-mismatch', 'Review this shot again with the current recording and calibration.'));
  }
  if (!candidate.framing) {
    return excluded(issue('geometry', 'missing-landmark-check', 'Check both landmarks near this strike and at the end of the clip.'));
  }
  const framingIssue = checkFraming(calibration, candidate.framing);
  if (framingIssue) {
    return excluded(framingIssue);
  }
  if (candidate.plane !== 'assumed') {
    return excluded(issue('geometry', 'out-of-plane', 'Use a straight smash in the calibrated flight lane.'));
  }
  if (candidate.trackStatus !== 'consistent') {
    return excluded(issue('tracking', 'inconsistent-track', 'Re-mark the cork where the track appears to zigzag or reverse.'));
  }
  if (!candidate.impact || candidate.impact.evidence === 'ambiguous') {
    return excluded(issue('impact', 'impact-ambiguous', 'Mark the last definite pre-contact frame and the first definite contact or departure frame.'));
  }

  const framesById = new Map(index.frames.map((frame) => [frame.id, frame]));
  const before = framesById.get(candidate.impact.beforeFrameId);
  const after = framesById.get(candidate.impact.afterFrameId);
  if (!before || !after || !isMeasurementFrame(before) || !isMeasurementFrame(after)) {
    return excluded(issue('impact', 'impact-frame-unusable', 'Choose two distinct usable exposures for the contact bracket.'));
  }
  if (before.segmentId !== after.segmentId || before.presentationUs >= after.presentationUs) {
    return excluded(issue('timing', 'impact-outside-capture-range', 'Choose ordered contact bounds within one verified capture range.'));
  }

  const resolved = resolveMarks(candidate, framesById, after, index.map.route === 'synthetic');
  if (!resolved.ok) {
    return excluded(resolved.issue);
  }
  const nominalClock = sampleClock(index, 0, {});
  const nominalTrack = timedTrack(before, after, resolved.value, nominalClock);
  if (!nominalTrack.ok) {
    return excluded(nominalTrack.issue);
  }
  const impactBracketUs = nominalTrack.value.impact;
  const impactUs = impactBracketUs[0] + (impactBracketUs[1] - impactBracketUs[0]) / 2;
  const nominalWindow = findMeasurementWindow(nominalTrack.value.marks, impactUs);
  if (!nominalWindow.ok) {
    return excluded(nominalWindow.issue);
  }

  const windows = [nominalWindow.value];
  const hasSlopeUncertainty = index.map.segments.some(({ id, tolerancePpm }) =>
    id === before.segmentId && tolerancePpm !== 0);
  const directions = hasSlopeUncertainty ? [0, -1, 1] as const : [0] as const;
  const clocks = [
    nominalClock,
    ...directions.slice(1).map((direction) => sampleClock(index, direction, {})),
    ...(uncertainty.readoutOffsetsUs ?? []).flatMap((offsets) =>
      directions.map((direction) => sampleClock(index, direction, offsets))),
  ];
  for (const clock of clocks) {
    const scenario = clock === nominalClock ? nominalTrack : timedTrack(before, after, resolved.value, clock);
    if (!scenario.ok) {
      return excluded(scenario.issue);
    }
    for (const contactUs of impactCases(scenario.value)) {
      const window = findMeasurementWindow(scenario.value.marks, contactUs);
      if (!window.ok) {
        return excluded(window.issue);
      }
      windows.push(window.value);
    }
  }

  const needed = new Map<string, CorkMark>();
  let lastPresentationUs = after.presentationUs;
  for (const window of windows) {
    for (const { frameId, mark, presentationUs } of window.timedMarks) {
      needed.set(frameId, mark);
      lastPresentationUs = Math.max(lastPresentationUs, presentationUs);
    }
  }
  const relevantFrames = index.frames.filter(({ presentationUs }) =>
    presentationUs >= before.presentationUs && presentationUs <= lastPresentationUs);
  const chronologyIssue = validateChronology(relevantFrames, before.segmentId, clocks);
  if (chronologyIssue) {
    return excluded(chronologyIssue);
  }

  const nominal = projectCorkMarks(needed, calibration, calibration.homography);
  if (!nominal.ok) {
    return excluded(nominal.issue);
  }
  const nominalPath = measureFlightPath(nominalWindow.value, nominal.value);
  if (!nominalPath.ok) {
    return excluded(nominalPath.issue);
  }
  const measured = nominalPath.value;
  if (measured.reversal) {
    return excluded(issue('tracking', 'track-reversal', 'Re-mark the cork where the measured path abruptly reverses.'));
  }
  const scenarios = calibrationScenarios(calibration);
  if (!scenarios.ok) {
    return excluded(scenarios.issue);
  }
  const matrices = [...scenarios.value];
  if (uncertainty.alternatePlanes?.length) {
    const inverse = invertMatrix3(calibration.homography);
    if (!inverse) {
      return excluded(issue('geometry', 'depth-scenario-invalid', 'Resolve the calibration before modeling depth uncertainty.'));
    }
    // Apply the alternate-plane transform to every calibration scenario.
    for (const alternate of uncertainty.alternatePlanes) {
      const planeToAlternate = multiplyMatrix3(alternate, inverse);
      matrices.push(...scenarios.value.map((matrix) => multiplyMatrix3(planeToAlternate, matrix)));
    }
  }
  let lowerM = measured.lowerM;
  let upperM = measured.upperM;
  for (const matrix of matrices) {
    const projected = projectCorkMarks(needed, calibration, matrix);
    if (!projected.ok) {
      return excluded(projected.issue);
    }
    for (const window of windows) {
      const path = measureFlightPath(window, projected.value);
      if (!path.ok) {
        return excluded(path.issue);
      }
      lowerM = Math.min(lowerM, path.value.lowerM);
      upperM = Math.max(upperM, path.value.upperM);
    }
  }
  if (!Number.isFinite(upperM) || measured.pathM <= 0) {
    return excluded(issue('tracking', 'invalid-track-distance', 'Mark distinct positions of the moving cork along the measured flight.'));
  }
  const issues: QualityIssue[] = [];
  if (!uncertainty.readoutOffsetsUs?.length) {
    issues.push({
      stage: 'timing', code: 'readout-unquantified', severity: 'warning',
      message: 'The timing range does not include a measured rolling-shutter bound.',
    });
  }
  return {
    candidate, issues,
    measurement: {
      metricVersion: METRIC_VERSION,
      sensitivityVersion: SENSITIVITY_VERSION,
      sourceSha256: candidate.sourceSha256,
      candidateId: candidate.id,
      candidateRevision: candidate.revision,
      calibrationId: calibration.input.id,
      calibrationRevision: calibration.input.revision,
      impactUs, impactBracketUs,
      endpointUs: [impactUs + WINDOW_START_US, impactUs + WINDOW_END_US],
      endpointM: measured.endpoints,
      supportingFrameIds: nominalWindow.value.timedMarks.map(({ frameId }) => frameId),
      pathM: measured.pathM, chordM: measured.chordM,
      nominalKmh: speedKmhFromPathM(measured.pathM),
      lowerKmh: speedKmhFromPathM(lowerM),
      upperKmh: speedKmhFromPathM(upperM),
      depth: uncertainty.alternatePlanes?.length ? 'bounded' : 'unbounded',
      uncertainty,
      replay: replayBounds(index, impactUs, before, after),
    },
  };
}
