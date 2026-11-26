import {
  METRIC_VERSION, SENSITIVITY_VERSION,
} from './contracts';
import type {
  Calibration, CorkMark, FrameIndex, IndexedFrame, Matrix3, Outcome, Pair, Point,
  QualityIssue, ReplayBounds, ShotCandidate, ShotReview, ShotUncertainty,
} from './contracts';
import {
  calibrationScenarios, checkFraming, containsPoint, invertMatrix3, multiplyMatrix3, projectPoint,
} from './geometry';
import { mapCaptureUs } from './timing';

export const WINDOW_START_US = 15_000;
export const WINDOW_END_US = 45_000;
const MAX_GAP_US = 10_000;
const MIN_MARKS = 4;
const KMH_PER_METRE = 3.6 / ((WINDOW_END_US - WINDOW_START_US) / 1_000_000);

type UsableFrame = IndexedFrame & { readonly captureUs: number; readonly segmentId: string };
type SampleTime = (frame: UsableFrame) => number | null;

interface ResolvedMark {
  readonly mark: CorkMark;
  readonly frame: UsableFrame;
}

interface TimedMark extends ResolvedMark {
  readonly timeUs: number;
}

interface TimedTrack {
  readonly impact: Pair<number>;
  readonly marks: readonly TimedMark[];
}

interface Window {
  readonly timedMarks: readonly TimedMark[];
  readonly start: { readonly next: number; readonly weight: number };
  readonly end: { readonly previous: number; readonly weight: number };
}

interface Position extends Point {
  readonly radiusM: number;
}

interface Path {
  readonly endpoints: Pair<Point>;
  readonly pathM: number;
  readonly chordM: number;
  readonly lowerM: number;
  readonly upperM: number;
  readonly reversal: boolean;
}

function issue(
  stage: QualityIssue['stage'], code: string, message: string, frameId?: string,
): QualityIssue {
  return { stage, code, message, severity: 'blocking', frameId };
}

function failure<T>(qualityIssue: QualityIssue): Outcome<T> {
  return { ok: false, issue: qualityIssue };
}

function isUsableFrame(frame: IndexedFrame): frame is UsableFrame {
  return frame.exposure === 'distinct' && frame.captureUs !== null &&
    frame.segmentId !== null && !frame.issues.some(({ severity }) => severity === 'blocking');
}

function resolveMarks(
  candidate: ShotCandidate, framesById: ReadonlyMap<string, IndexedFrame>, after: UsableFrame, synthetic: boolean,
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
    if (!frame || !isUsableFrame(frame)) {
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
  before: UsableFrame, after: UsableFrame, marks: readonly ResolvedMark[], sampleTime: SampleTime,
): Outcome<TimedTrack> {
  const start = sampleTime(before);
  const end = sampleTime(after);
  if (start === null || end === null || end <= start || end - start > MAX_GAP_US) {
    return failure(issue('impact', 'invalid-impact-interval', 'Choose a defensible contact bracket of at most 10 ms.', after.id));
  }
  let previous = end;
  const timed: TimedMark[] = [];
  for (const resolved of marks) {
    const timeUs = sampleTime(resolved.frame);
    if (timeUs === null || (resolved.frame.id !== after.id && timeUs <= previous)) {
      return failure(issue('timing', 'invalid-capture-order', 'Verify distinct capture times and row timing across the shot.', resolved.frame.id));
    }
    previous = timeUs;
    timed.push({ ...resolved, timeUs });
  }
  return { ok: true, value: { impact: [start, end], marks: timed } };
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

function windowFor(marks: readonly TimedMark[], impactUs: number): Outcome<Window> {
  const startUs = impactUs + WINDOW_START_US;
  const endUs = impactUs + WINDOW_END_US;
  const nextStart = marks.findIndex(({ timeUs }) => timeUs >= startUs);
  const nextEnd = marks.findIndex(({ timeUs }) => timeUs >= endUs);
  if (nextStart < 0 || nextEnd < 0 || marks[0].timeUs > startUs) {
    return failure(issue('tracking', 'window-uncovered', 'Add clear cork marks covering both endpoints throughout the impact and timing ranges.'));
  }

  const first = marks[nextStart].timeUs === startUs ? nextStart : nextStart - 1;
  const previousEnd = marks[nextEnd].timeUs === endUs ? nextEnd : nextEnd - 1;
  for (let position = first + 1; position <= nextEnd; position += 1) {
    if (marks[position].timeUs - marks[position - 1].timeUs > MAX_GAP_US) {
      return failure(issue('tracking', 'mark-gap-too-wide', 'Add a clear cork mark to keep each measurement gap at or below 10 ms.', marks[position].frame.id));
    }
  }

  const startWeight = first === nextStart ? 0 :
    (startUs - marks[first].timeUs) / (marks[nextStart].timeUs - marks[first].timeUs);
  const endWeight = previousEnd === nextEnd ? 0 :
    (endUs - marks[previousEnd].timeUs) / (marks[nextEnd].timeUs - marks[previousEnd].timeUs);
  return {
    ok: true,
    value: {
      timedMarks: marks.slice(first, nextEnd + 1),
      start: { next: nextStart - first, weight: startWeight },
      end: { previous: previousEnd - first, weight: endWeight },
    },
  };
}

function projectMarks(
  needed: ReadonlyMap<string, CorkMark>, calibration: Calibration, matrix: Matrix3,
): Outcome<Map<string, Position>> {
  const region = calibration.input.cornersPx;
  const denominatorSigns = region.map(({ x, y }) => Math.sign(matrix[6] * x + matrix[7] * y + matrix[8]));
  if (denominatorSigns.some((sign) => !sign || sign !== denominatorSigns[0])) {
    return failure(issue('geometry', 'calibration-scenario-invalid', 'Resolve the calibration uncertainty across the measured flight area.'));
  }
  const projected = new Map<string, Position>();
  for (const [id, mark] of needed) {
    const nominal = projectPoint(matrix, mark.pointPx);
    if (!nominal || !containsPoint(region, mark.pointPx)) {
      return failure(issue('geometry', 'mark-outside-calibration', 'Keep the measured flight inside the calibrated target area.', id));
    }
    let radiusM = 0;
    for (const dx of [-mark.radiusPx, mark.radiusPx]) {
      for (const dy of [-mark.radiusPx, mark.radiusPx]) {
        const corner = { x: mark.pointPx.x + dx, y: mark.pointPx.y + dy };
        const bound = projectPoint(matrix, corner);
        if (!bound || !containsPoint(region, corner)) {
          return failure(issue('geometry', 'mark-uncertainty-outside-calibration', 'Keep the cork and its mark uncertainty inside the calibrated target area.', id));
        }
        radiusM = Math.max(radiusM, Math.hypot(bound.x - nominal.x, bound.y - nominal.y));
      }
    }
    projected.set(id, { ...nominal, radiusM });
  }
  return { ok: true, value: projected };
}

function interpolate(left: Position, right: Position, weight: number): Position {
  return {
    x: left.x + weight * (right.x - left.x),
    y: left.y + weight * (right.y - left.y),
    radiusM: left.radiusM + weight * (right.radiusM - left.radiusM),
  };
}

function hasReversed(left: Position, middle: Position, right: Position): boolean {
  const incoming = { x: middle.x - left.x, y: middle.y - left.y };
  const outgoing = { x: right.x - middle.x, y: right.y - middle.y };
  const incomingLength = Math.hypot(incoming.x, incoming.y);
  const outgoingLength = Math.hypot(outgoing.x, outgoing.y);
  const incomingError = left.radiusM + middle.radiusM;
  const outgoingError = middle.radiusM + right.radiusM;
  const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
  const tolerance = incomingError * outgoingLength + outgoingError * incomingLength +
    incomingError * outgoingError + 1e-12 * incomingLength * outgoingLength;
  return dot < -tolerance;
}

function measurePath(window: Window, points: ReadonlyMap<string, Position>): Path {
  const marks = window.timedMarks.map(({ frame }) => points.get(frame.id)!);
  const first = interpolate(marks[0], marks[window.start.next], window.start.weight);
  const last = interpolate(marks[window.end.previous], marks[marks.length - 1], window.end.weight);
  const interiorStart = window.start.weight === 0 ? 1 : window.start.next;
  const interiorEnd = window.end.weight === 0 ? window.end.previous : window.end.previous + 1;
  const path = [first, ...marks.slice(interiorStart, interiorEnd), last];

  let pathM = 0;
  let lowerM = 0;
  let upperM = 0;
  let reversal = false;
  for (let position = 1; position < path.length; position += 1) {
    const left = path[position - 1];
    const right = path[position];
    const length = Math.hypot(right.x - left.x, right.y - left.y);
    const error = left.radiusM + right.radiusM;
    pathM += length;
    lowerM += Math.max(0, length - error);
    upperM += length + error;
    if (position > 1 && hasReversed(path[position - 2], left, right)) {
      reversal = true;
    }
  }
  return {
    endpoints: [{ x: first.x, y: first.y }, { x: last.x, y: last.y }],
    pathM, lowerM, upperM, reversal,
    chordM: Math.hypot(last.x - first.x, last.y - first.y),
  };
}

function blocksRange(frame: IndexedFrame, segmentId: string): boolean {
  return frame.segmentId !== segmentId ||
    frame.issues.some(({ stage, severity }) => stage === 'timing' && severity === 'blocking');
}

function validateChronology(
  frames: readonly IndexedFrame[], segmentId: string, clocks: readonly SampleTime[],
): QualityIssue | null {
  const usable: UsableFrame[] = [];
  for (const frame of frames) {
    if (blocksRange(frame, segmentId)) {
      return frame.issues.find(({ stage, severity }) => stage === 'timing' && severity === 'blocking') ??
        issue('timing', 'interrupted-capture-range', 'Use a strike wholly within one verified capture range.', frame.id);
    }
    if (isUsableFrame(frame)) {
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

function replayBounds(index: FrameIndex, impactUs: number, before: UsableFrame, after: UsableFrame): ReplayBounds {
  let start = before;
  let end = after;
  for (let position = index.frames.indexOf(before) - 1; position >= 0; position -= 1) {
    const frame = index.frames[position];
    if (blocksRange(frame, before.segmentId)) {
      break;
    }
    if (isUsableFrame(frame)) {
      if (frame.captureUs < impactUs - 20_000) {
        break;
      }
      start = frame;
    }
  }
  for (let position = index.frames.indexOf(after) + 1; position < index.frames.length; position += 1) {
    const frame = index.frames[position];
    if (blocksRange(frame, after.segmentId)) {
      break;
    }
    if (isUsableFrame(frame)) {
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
  if (!before || !after || !isUsableFrame(before) || !isUsableFrame(after)) {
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
  const nominalWindow = windowFor(nominalTrack.value.marks, impactUs);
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
      const window = windowFor(scenario.value.marks, contactUs);
      if (!window.ok) {
        return excluded(window.issue);
      }
      windows.push(window.value);
    }
  }

  const needed = new Map<string, CorkMark>();
  let lastPresentationUs = after.presentationUs;
  for (const window of windows) {
    for (const { frame, mark } of window.timedMarks) {
      needed.set(frame.id, mark);
      lastPresentationUs = Math.max(lastPresentationUs, frame.presentationUs);
    }
  }
  const relevantFrames = index.frames.filter(({ presentationUs }) =>
    presentationUs >= before.presentationUs && presentationUs <= lastPresentationUs);
  const chronologyIssue = validateChronology(relevantFrames, before.segmentId, clocks);
  if (chronologyIssue) {
    return excluded(chronologyIssue);
  }

  const nominal = projectMarks(needed, calibration, calibration.homography);
  if (!nominal.ok) {
    return excluded(nominal.issue);
  }
  const measured = measurePath(nominalWindow.value, nominal.value);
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
    const projected = projectMarks(needed, calibration, matrix);
    if (!projected.ok) {
      return excluded(projected.issue);
    }
    for (const window of windows) {
      const path = measurePath(window, projected.value);
      lowerM = Math.min(lowerM, path.lowerM);
      upperM = Math.max(upperM, path.upperM);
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
      supportingFrameIds: nominalWindow.value.timedMarks.map(({ frame }) => frame.id),
      pathM: measured.pathM, chordM: measured.chordM,
      nominalKmh: measured.pathM * KMH_PER_METRE,
      lowerKmh: lowerM * KMH_PER_METRE,
      upperKmh: upperM * KMH_PER_METRE,
      depth: uncertainty.alternatePlanes?.length ? 'bounded' : 'unbounded',
      uncertainty,
      replay: replayBounds(index, impactUs, before, after),
    },
  };
}
