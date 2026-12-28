import { distance, multiplyMatrix3 } from '../geometry/projective';
import { evaluateAutomaticSmash } from './automatic-speed';
import type {
  CalibrationInput, CaptureMap, ClipIdentity, CorkMark, FrameIndex, FramingCheck, Matrix3, Outcome, Pair, QualityIssue,
  ShotCandidate, SourceSample, TrackTimeBase,
} from './contracts';
import { calibrate } from './geometry';
import { indexFrames, isMeasurementFrame } from './timing';

/** Developer acquisition only. The caller must establish hardware provenance outside the recording.
 * This adapter checks consistency. It cannot authenticate a user-authored JSON document. */
export interface ClockEvidence {
  readonly kind: 'hardware-exposures';
  readonly fps: 120 | 240;
  readonly map: CaptureMap;
  readonly readoutUs: number;
  readonly exposureUs: number;
  readonly clockToleranceUs: number;
  /** In sensor acquisition order. Sequence is the hardware counter, ordinal the corresponding MP4 packet. */
  readonly exposures: readonly { readonly ordinal: number; readonly sequence: number; readonly sensorUs: number }[];
}

interface CaptureSource {
  readonly clip: ClipIdentity;
  readonly timeBase: TrackTimeBase;
  readonly samples: readonly SourceSample[];
  readonly width: number;
  readonly height: number;
}

interface Crop {
  readonly frameId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly luma: Uint8Array;
}

export interface SideOnCapture {
  readonly source: CaptureSource;
  readonly clock: ClockEvidence;
  readonly target: CalibrationInput;
  readonly framing: FramingCheck;
  /** Independent, surveyed frontoparallel practice lane and bound on actual cross-lane deviation. */
  readonly lane: { distanceM: number; maxDeviationM: number; evidenceId: string; straight: boolean };
  readonly impact: NonNullable<ShotCandidate['impact']> & { rowsPx: Pair<number> };
  readonly crops: readonly Crop[];
  readonly flightEndPresentationUs: number;
}

function fail(stage: QualityIssue['stage'], code: string, message: string): Outcome<never> {
  return { ok: false, issue: { severity: 'blocking', stage, code, message } };
}

/** A playback rate is never evidence of a hardware clock, even at 240 fps. */
export function verifyCaptureClock(source: CaptureSource, clock?: ClockEvidence): Outcome<FrameIndex> {
  if (!clock || clock.kind !== 'hardware-exposures' || clock.map?.route !== 'qualified' ||
    ![120, 240].includes(clock.fps) || !Array.isArray(clock.exposures) ||
    clock.exposures.length !== source.samples.length || clock.exposures.length < clock.fps + 1 ||
    ![clock.readoutUs, clock.exposureUs, clock.clockToleranceUs].every(Number.isSafeInteger) ||
    Math.abs(clock.readoutUs) >= 1e6 / clock.fps || clock.exposureUs <= 0 ||
    clock.exposureUs > 1e6 / clock.fps || clock.clockToleranceUs < 0 || clock.clockToleranceUs > 100) {
    return fail('timing', 'hardware-evidence-missing', 'Need a complete, independently timed 120 or 240 Hz sensor log.');
  }
  const result = indexFrames(source.clip, source.timeBase, source.samples, clock.map);
  if (!result.ok) return result;
  const periodUs = 1e6 / clock.fps;
  for (const [i, frame] of result.value.frames.entries()) {
    const exposure = clock.exposures[i], last = clock.exposures[i - 1];
    if (!isMeasurementFrame(frame) || !exposure || exposure.ordinal !== frame.ordinal ||
      !Number.isSafeInteger(exposure.sensorUs) || !Number.isSafeInteger(exposure.sequence) ||
      Math.abs(frame.captureUs - exposure.sensorUs) > clock.clockToleranceUs ||
      last && (exposure.sequence !== last.sequence + 1 ||
        Math.abs(exposure.sensorUs - last.sensorUs - periodUs) > .02 * periodUs + 2 * clock.clockToleranceUs)) {
      return fail('timing', 'hardware-clock-disagrees', 'Exposure sequence, original samples and mapped sensor times disagree.');
    }
  }
  return result;
}

// Controlled high-contrast rig only. The isolated white cork must resolve into one compact,
// approximately round component, distinct from the skirt and fully inside the observation window.
function locateCork({ frameId, x, y, width, height, luma }: Crop, source: CaptureSource): CorkMark | null {
  if (![x, y, width, height].every(Number.isSafeInteger) || width < 7 || height < 7 || x < 0 || y < 0 ||
    x + width > source.width || y + height > source.height || luma.length !== width * height) return null;
  let left = width, right = 0, top = height, bottom = 0, area = 0, sx = 0, sy = 0;
  for (let i = 0; i < luma.length; i++) {
    if (luma[i] < 200) continue;
    const u = i % width, v = Math.floor(i / width);
    left = Math.min(left, u);
    right = Math.max(right, u);
    top = Math.min(top, v);
    bottom = Math.max(bottom, v);
    area++;
    sx += u;
    sy += v;
  }
  const w = right - left + 1, h = bottom - top + 1;
  if (left < 1 || top < 1 || right + 1 >= width || bottom + 1 >= height ||
    Math.min(w, h) < 5 || Math.max(w, h) > 40 || Math.max(w, h) / Math.min(w, h) > 1.25 ||
    area < .6 * w * h || area > .9 * w * h) return null;
  const u = sx / area, v = sy / area;
  if (Math.abs(u - (left + right) / 2) > .5 || Math.abs(v - (top + bottom) / 2) > .5) return null;
  // A hollow or split blob can have the same aspect ratio and centroid as a cork.
  for (let j = top; j <= bottom; ++j) for (let i = left; i <= right; ++i) {
    if (Math.hypot((i-u)/w, (j-v)/h) < .35 && luma[j*width + i] < 200) return null;
  }
  return { frameId, pointPx: { x: x + u, y: y + v }, radiusPx: Math.max(1, Math.abs(w-h)/2), status: 'usable' };
}

/** The lane-depth perturbation assumes a frontoparallel target and a centered pinhole.
 * Check every edge and diagonal for a consistent local scale before using that model. */
function supportsLane(target: CalibrationInput, source: CaptureSource) {
  if (!target?.id?.trim() || !target.framingId?.trim() || !Number.isSafeInteger(target.revision) ||
    target.cornersPx?.length !== 4 || target.cornersM?.length !== 4 || target.cornerRadiusPx?.length !== 4 ||
    !target.cornerRadiusPx.every(radius => radius >= 1) ||
    !target.cornersPx.every(p => p.x >= 0 && p.x < source.width && p.y >= 0 && p.y < source.height)) return false;
  const scales: number[] = [];
  for (let i = 0; i < 4; ++i) for (let j = 0; j < i; ++j) {
    scales.push(distance(target.cornersPx[i], target.cornersPx[j]) / distance(target.cornersM[i], target.cornersM[j]));
  }
  return Math.max(...scales) / Math.min(...scales) <= 1.02;
}

/** Qualify a controlled side-on experiment through the same bounded measurement core as replay. */
export function measureSideOnCapture(input: SideOnCapture): ReturnType<typeof evaluateAutomaticSmash> {
  const { source, clock, lane, target, impact, framing, crops } = input;
  const index = verifyCaptureClock(source, clock);
  if (!index.ok) return index;
  if (![source.width, source.height].every(v => Number.isSafeInteger(v) && v > 0) ||
    lane?.straight !== true || !lane.evidenceId?.trim() || !Number.isFinite(lane.distanceM) ||
    !Number.isFinite(lane.maxDeviationM) || !(lane.maxDeviationM > 0 && lane.maxDeviationM < lane.distanceM) ||
    !supportsLane(target, source) || !index.value.frames.some(f => f.id === target.targetFrameId)) {
    return fail('geometry', 'practice-lane-unverified', 'Need a source-linked target and an independently bounded straight lane.');
  }
  if (!impact || !['contact', 'departure'].includes(impact.evidence) ||
    !Array.isArray(impact.rowsPx) || impact.rowsPx.length !== 2 ||
    ![impact.rowsPx[0], impact.rowsPx[1]].every(row => Number.isFinite(row) && row >= 0 && row < source.height)) {
    return fail('impact', 'impact-ambiguous', 'Need a supported contact bracket with known image rows.');
  }
  const calibration = calibrate(target);
  if (!calibration.ok) return calibration;
  const marks: CorkMark[] = [];
  for (const crop of crops) {
    const mark = locateCork(crop, source);
    if (!mark) return fail('tracking', 'unresolved-cork', 'The cork must be isolated and resolved on distinct source frames.');
    marks.push(mark);
  }
  const candidate: ShotCandidate = {
    id: impact.afterFrameId, revision: 1, sourceSha256: source.clip.sourceSha256,
    calibrationId: target.id, calibrationRevision: target.revision, navigationFrameId: impact.afterFrameId,
    reviewState: 'reviewed', plane: 'assumed', trackStatus: 'consistent', marks, framing, impact,
  };
  // For a frontoparallel plane the two depth extremes scale rays about the calibrated principal point.
  const sides = [-1, 1];
  const alternatePlanes = sides.map(sign => {
    const factor = 1 + sign * lane.maxDeviationM / lane.distanceM;
    const shift: Matrix3 = [
      factor, 0, (1 - factor) * source.width / 2, 0, factor, (1 - factor) * source.height / 2, 0, 0, 1,
    ];
    return multiplyMatrix3(calibration.value.homography, shift);
  });
  const rows = new Map(marks.map(mark => [mark.frameId, mark.pointPx.y]));
  rows.set(impact.beforeFrameId, impact.rowsPx[0]);
  rows.set(impact.afterFrameId, impact.rowsPx[1]);
  // Capture origin is the center-row exposure midpoint. Exercise timing and bracket extremes.
  const boundUs = Math.ceil(clock.exposureUs / 2) + clock.clockToleranceUs;
  const readoutOffsetsUs = sides.flatMap(a => sides.map(b => Object.fromEntries([...rows].map(([id, row]) =>
    [id, Math.round(clock.readoutUs * (row / source.height - .5)) + (id === impact.beforeFrameId ? a : b) * boundUs]))));
  return evaluateAutomaticSmash(candidate, index.value, calibration.value,
    { alternatePlanes, readoutOffsetsUs }, input.flightEndPresentationUs);
}
