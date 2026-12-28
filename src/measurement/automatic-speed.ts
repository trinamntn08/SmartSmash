import type { Calibration, FrameIndex, Measurement, Outcome, ShotCandidate, ShotUncertainty } from './contracts';
import { evaluateShot } from './shot';
import { isMeasurementFrame } from './timing';

export interface ReplaySpeedWindow {
  readonly startUs: number;
  /** Exclusive. */
  readonly endUs: number;
  readonly kmh: number;
  readonly comparison?: Pick<Measurement, 'metricVersion'|'sourceSha256'|'calibrationId'|'calibrationRevision'
    |'lowerKmh'|'upperKmh'|'depth'>;
}

interface AutomaticSmashMeasurement {
  readonly measurement: Measurement;
  readonly window: ReplaySpeedWindow;
}

const MAX_RELATIVE_SPEED_BOUND = 0.15;
const MAX_REPLAY_US = 1_500_000;

/** Evaluate a smash once its capture, cork, and flight-plane evidence has been recovered from the source. */
export function evaluateAutomaticSmash(
  candidate: ShotCandidate, index: FrameIndex, calibration: Calibration,
  uncertainty: ShotUncertainty, flightEndPresentationUs: number,
): Outcome<AutomaticSmashMeasurement> {
  if (index.map.route !== 'qualified') {
    return { ok: false, issue: { stage: 'timing', severity: 'blocking', code: 'automatic-capture-unverified',
      message: 'Shuttle speed needs a verified capture clock for this source recording.' } };
  }
  if (!uncertainty.readoutOffsetsUs?.length || !uncertainty.alternatePlanes?.length) {
    return { ok: false, issue: { stage: 'geometry', severity: 'blocking', code: 'automatic-flight-unbounded',
      message: 'Shuttle speed needs bounded exposure timing and flight-plane error.' } };
  }
  const { measurement, issues } = evaluateShot(candidate, index, calibration, uncertainty);
  if (!measurement) {
    return { ok: false, issue: issues.find((issue) => issue.severity === 'blocking') ??
      { stage: 'tracking', severity: 'blocking', code: 'automatic-measurement-unavailable',
        message: 'The smash does not have sufficient evidence for speed.' } };
  }
  const { nominalKmh, lowerKmh, upperKmh } = measurement;
  if (!Number.isFinite(nominalKmh) || nominalKmh <= 0 || Math.max(nominalKmh - lowerKmh, upperKmh - nominalKmh) > nominalKmh * MAX_RELATIVE_SPEED_BOUND) {
    return { ok: false, issue: { stage: 'tracking', severity: 'blocking', code: 'automatic-speed-uncertain',
      message: 'The smash speed uncertainty is too wide.' } };
  }
  const supportIds = new Set(measurement.supportingFrameIds);
  const support = index.frames.filter((frame) => supportIds.has(frame.id));
  const endpoint = support.find((frame) => isMeasurementFrame(frame) && frame.captureUs >= measurement.endpointUs[1]);
  if (!endpoint || !Number.isSafeInteger(flightEndPresentationUs)
    || support.some((frame) => frame.presentationUs >= flightEndPresentationUs)) {
    return { ok: false, issue: { stage: 'tracking', severity: 'blocking', code: 'automatic-replay-window-missing',
      message: 'The measured flight ends before speed can be displayed.' } };
  }
  return { ok: true, value: { measurement, window: {
    startUs: endpoint.presentationUs,
    endUs: Math.min(flightEndPresentationUs, endpoint.presentationUs + MAX_REPLAY_US),
    kmh: nominalKmh,
    comparison: {
      metricVersion: measurement.metricVersion, sourceSha256: measurement.sourceSha256,
      calibrationId: measurement.calibrationId, calibrationRevision: measurement.calibrationRevision,
      lowerKmh, upperKmh, depth: measurement.depth,
    },
  } } };
}
