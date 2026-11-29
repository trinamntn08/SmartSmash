import { SCHEMA_VERSION } from './contracts';
import type {
  CaptureMap,
  CaptureSegment,
  ClipIdentity,
  FrameIndex,
  IndexedFrame,
  Outcome,
  Pair,
  QualityIssue,
  SourceSample,
  TrackTimeBase,
} from './contracts';

const MICROSECONDS_PER_SECOND = 1_000_000n;
const PARTS_PER_MILLION = 1_000_000n;
export const MAX_MEASUREMENT_GAP_US = 10_000;

export type MeasurementFrame = IndexedFrame & { readonly captureUs: number; readonly segmentId: string };

export function isMeasurementFrame(frame: IndexedFrame): frame is MeasurementFrame {
  return frame.exposure === 'distinct' && frame.captureUs !== null &&
    frame.segmentId !== null && !frame.issues.some(({ severity }) => severity === 'blocking');
}

export function hasBlockingTimingIssue(frame: IndexedFrame): boolean {
  return frame.issues.some(({ stage, severity }) => stage === 'timing' && severity === 'blocking');
}

export function blocksCaptureRange(frame: IndexedFrame, segmentId: string | null): boolean {
  return frame.segmentId !== segmentId || hasBlockingTimingIssue(frame);
}

export function contactInterval(startUs: number | null, endUs: number | null): Pair<number> | null {
  return startUs !== null && endUs !== null && endUs > startUs && endUs - startUs <= MAX_MEASUREMENT_GAP_US
    ? [startUs, endUs] : null;
}

/** Segment used when grouping drafts that mark the same contact. */
export function contactSegment(frames: readonly IndexedFrame[], before: number, after: number): string | null {
  const start = frames[before];
  const end = frames[after];
  const segment = start?.segmentId;
  if (!segment || !end || before >= after ||
      start.exposure !== 'distinct' || end.exposure !== 'distinct' ||
      !contactInterval(start.captureUs, end.captureUs) ||
      frames.slice(before, after + 1).some((frame) => blocksCaptureRange(frame, segment))) {
    return null;
  }
  return segment;
}

function timingIssue(
  code: string,
  message: string,
  severity: QualityIssue['severity'] = 'blocking',
  frameId?: string,
  segmentId?: string,
): QualityIssue {
  return {
    code, stage: 'timing', severity, message,
    ...(frameId === undefined ? {} : { frameId }),
    ...(segmentId === undefined ? {} : { segmentId }),
  };
}

function nonemptyText(value: string): boolean {
  return typeof value === 'string' && Boolean(value.trim());
}

function validIdentity(clip: ClipIdentity): boolean {
  return Boolean(clip)
    && typeof clip.sourceSha256 === 'string'
    && /^[a-f0-9]{64}$/i.test(clip.sourceSha256)
    && Number.isSafeInteger(clip.trackId) && clip.trackId >= 0;
}

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function sameClip(left: ClipIdentity, right: ClipIdentity): boolean {
  return left.trackId === right.trackId
    && left.sourceSha256.toLowerCase() === right.sourceSha256.toLowerCase();
}

export function sourceFrameId(clip: ClipIdentity, ordinal: number): string {
  return `${clip.sourceSha256.toLowerCase()}:${clip.trackId}:${ordinal}`;
}

function validSegment(segment: CaptureSegment): boolean {
  return Boolean(segment)
    && nonemptyText(segment.id) && nonemptyText(segment.evidenceId)
    && Number.isSafeInteger(segment.firstOrdinal) && segment.firstOrdinal >= 0
    && Number.isSafeInteger(segment.lastOrdinal) && segment.lastOrdinal >= segment.firstOrdinal
    && Number.isSafeInteger(segment.ptsOriginTicks) && Number.isSafeInteger(segment.captureOriginUs)
    && positiveInteger(segment.rateNumerator) && positiveInteger(segment.rateDenominator)
    && Number.isSafeInteger(segment.tolerancePpm)
    && segment.tolerancePpm >= 0 && segment.tolerancePpm < Number(PARTS_PER_MILLION);
}

function validSample(sample: SourceSample): boolean {
  return Boolean(sample)
    && Number.isSafeInteger(sample.ordinal) && sample.ordinal >= 0
    && Number.isSafeInteger(sample.ptsTicks) && Number.isSafeInteger(sample.dtsTicks)
    && positiveInteger(sample.durationTicks) && Number.isSafeInteger(sample.presentationUs)
    && typeof sample.sync === 'boolean'
    && ['distinct', 'duplicate', 'uncertain', 'corrupt'].includes(sample.exposure);
}

function checkedSegments(clip: ClipIdentity, map: CaptureMap): Outcome<readonly CaptureSegment[]> {
  if (!map || map.schemaVersion !== SCHEMA_VERSION || !validIdentity(map.clip)
    || !sameClip(clip, map.clip) || !['synthetic', 'qualified'].includes(map.route)
    || !nonemptyText(map.epoch) || !Array.isArray(map.segments)) {
    return {
      ok: false,
      issue: timingIssue('timing-invalid-map', 'Supply a verified capture map for this exact original and video track.'),
    };
  }
  if (!map.segments.every(validSegment)) {
    return {
      ok: false,
      issue: timingIssue('timing-invalid-segment', 'Correct the capture map segment timing or include its verification evidence.'),
    };
  }
  const ordered = [...map.segments].sort((left, right) => left.firstOrdinal - right.firstOrdinal);
  const ids = new Set<string>();
  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index];
    const previous = ordered[index - 1];
    if (ids.has(current.id) || (previous && previous.lastOrdinal >= current.firstOrdinal)) {
      return {
        ok: false,
        issue: timingIssue('timing-overlapping-segments', 'Supply distinct, nonoverlapping capture map segments.', 'blocking', undefined, current.id),
      };
    }
    ids.add(current.id);
  }
  return { ok: true, value: ordered };
}

/** Round the final timestamp to the nearest microsecond, with ties away from zero. */
function captureAt(
  ptsTicks: number,
  segment: CaptureSegment,
  timeBase: TrackTimeBase,
  toleranceDirection: -1 | 0 | 1,
): number | null {
  const elapsedTicks = BigInt(ptsTicks) - BigInt(segment.ptsOriginTicks);
  const adjustedRate = PARTS_PER_MILLION + BigInt(toleranceDirection) * BigInt(segment.tolerancePpm);
  const denominator = BigInt(timeBase.denominator) * BigInt(segment.rateDenominator) * PARTS_PER_MILLION;
  const elapsedNumerator = elapsedTicks * BigInt(timeBase.numerator) * MICROSECONDS_PER_SECOND
    * BigInt(segment.rateNumerator) * adjustedRate;
  const numerator = BigInt(segment.captureOriginUs) * denominator + elapsedNumerator;
  const magnitude = numerator < 0n ? -numerator : numerator;
  const rounded = (magnitude * 2n + denominator) / (denominator * 2n);
  const time = Number(numerator < 0n ? -rounded : rounded);
  return Number.isSafeInteger(time) ? time : null;
}

function repeatedValues(samples: readonly SourceSample[], key: 'ptsTicks' | 'presentationUs'): Set<number> {
  const seen = new Set<number>();
  const repeated = new Set<number>();
  for (const sample of samples) {
    const value = sample[key];
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return repeated;
}

function untimeFrame(frame: IndexedFrame, code: string, message: string, severity?: QualityIssue['severity']): IndexedFrame {
  return {
    ...frame,
    captureUs: null,
    issues: [...frame.issues, timingIssue(code, message, severity, frame.id, frame.segmentId ?? undefined)],
  };
}

function checkExposure(frame: IndexedFrame, framesByOrdinal: ReadonlyMap<number, IndexedFrame>): IndexedFrame {
  if (frame.captureUs === null) return frame;
  switch (frame.exposure) {
    case 'distinct':
      return frame;
    case 'corrupt':
      return untimeFrame(frame, 'timing-unusable-image', 'Skip this corrupt image and check the remaining mark spacing.', 'warning');
    case 'uncertain':
      return untimeFrame(frame, 'timing-uncertain-exposure', 'Use a range with independently verified distinct exposures.');
    case 'duplicate': {
      const original = frame.duplicateOfOrdinal === undefined ? undefined : framesByOrdinal.get(frame.duplicateOfOrdinal);
      const validLink = original?.exposure === 'distinct' && original.captureUs !== null
        && original.segmentId === frame.segmentId
        && original.presentationUs < frame.presentationUs
        && original.captureUs < frame.captureUs;
      return validLink
        ? untimeFrame(frame, 'timing-duplicate-exposure', 'Mark the distinct source exposure instead of this repeated image.', 'warning')
        : untimeFrame(frame, 'timing-unverified-duplicate', 'Verify the source exposure for this repeated image or review another range.');
    }
  }
}

function checkChronology(frames: readonly IndexedFrame[]): IndexedFrame[] {
  const invalid = new Set<string>();
  let latest: IndexedFrame | undefined;
  for (const frame of frames) {
    if (frame.captureUs === null || frame.exposure !== 'distinct') continue;
    if (latest?.captureUs != null && latest.captureUs >= frame.captureUs) {
      invalid.add(latest.id);
      invalid.add(frame.id);
    } else {
      latest = frame;
    }
  }
  return frames.map((frame) => invalid.has(frame.id)
    ? untimeFrame(frame, 'timing-nonmonotonic-capture', 'Review another range or correct the capture mapping: distinct exposure times must strictly increase.')
    : frame);
}

/**
 * Index source samples under an externally verified capture map.
 * The adapter establishes provenance and the capture-clock evidence before it calls this function.
 */
export function indexFrames(
  clip: ClipIdentity,
  timeBase: TrackTimeBase,
  samples: readonly SourceSample[],
  map: CaptureMap,
): Outcome<FrameIndex> {
  if (!validIdentity(clip) || !timeBase
    || !positiveInteger(timeBase.numerator) || !positiveInteger(timeBase.denominator)) {
    return {
      ok: false,
      issue: timingIssue('timing-invalid-track', 'Supply the original file hash, video track and integer time base.'),
    };
  }
  const segments = checkedSegments(clip, map);
  if (!segments.ok) return segments;
  if (!Array.isArray(samples) || samples.length === 0 || !samples.every(validSample)) {
    return {
      ok: false,
      issue: timingIssue('timing-invalid-samples', 'Index the original track samples with their integer timestamps and durations.'),
    };
  }
  const byOrdinal = [...samples].sort((left, right) => left.ordinal - right.ordinal);
  for (let index = 1; index < byOrdinal.length; index += 1) {
    const previous = byOrdinal[index - 1];
    const current = byOrdinal[index];
    if (previous.ordinal === current.ordinal || previous.dtsTicks > current.dtsTicks) {
      return {
        ok: false,
        issue: timingIssue('timing-invalid-decode-order', 'Use unique source ordinals in the track’s decode order.'),
      };
    }
  }

  const repeatedRawPts = repeatedValues(samples, 'ptsTicks');
  const repeatedPresentation = repeatedValues(samples, 'presentationUs');
  let segmentIndex = 0;
  const frames = byOrdinal.map((sample): IndexedFrame => {
    while (segmentIndex < segments.value.length && segments.value[segmentIndex].lastOrdinal < sample.ordinal) {
      segmentIndex += 1;
    }
    const candidate = segments.value[segmentIndex];
    const segment = candidate && candidate.firstOrdinal <= sample.ordinal ? candidate : undefined;
    const frame: IndexedFrame = {
      ...sample,
      id: sourceFrameId(clip, sample.ordinal),
      segmentId: segment?.id ?? null,
      captureUs: null,
      issues: [],
    };
    if (!segment) {
      return untimeFrame(frame, 'timing-unmapped-sample', 'Use a verified capture range for this original file.');
    }
    if (repeatedRawPts.has(sample.ptsTicks) || repeatedPresentation.has(sample.presentationUs)) {
      return untimeFrame(frame, 'timing-ambiguous-sample', 'Use samples with unambiguous timestamps and source identity.');
    }
    const captureUs = captureAt(sample.ptsTicks, segment, timeBase, 0);
    return captureUs === null
      ? untimeFrame(frame, 'timing-unsafe-capture-time', 'Use a capture epoch that retains microsecond precision.')
      : { ...frame, captureUs };
  });
  frames.sort((left, right) => left.presentationUs - right.presentationUs
    || left.ptsTicks - right.ptsTicks || left.ordinal - right.ordinal);
  const chronological = checkChronology(frames);
  const framesByOrdinal = new Map(chronological.map((frame) => [frame.ordinal, frame]));
  return {
    ok: true,
    value: { clip, timeBase, map, frames: chronological.map((frame) => checkExposure(frame, framesByOrdinal)) },
  };
}

export function mapCaptureUs(frame: IndexedFrame, index: FrameIndex, toleranceDirection: -1 | 0 | 1 = 0): number | null {
  if (frame.id !== sourceFrameId(index.clip, frame.ordinal)) return null;
  if (frame.captureUs === null || toleranceDirection === 0) return frame.captureUs;
  const segment = index.map.segments.find((value) => value.id === frame.segmentId);
  return segment ? captureAt(frame.ptsTicks, segment, index.timeBase, toleranceDirection) : null;
}

export function findFrame(index: FrameIndex, id: string): IndexedFrame | undefined {
  return index.frames.find((frame) => frame.id === id);
}
