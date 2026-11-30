import type { FrameTimeline, IndexedFrame, ShotReview } from '../../measurement/contracts';
import { blocksCaptureRange, hasBlockingTimingIssue } from '../../measurement/timing';

export interface RallyStrokeMarks {
  readonly startFrameId: string | null;
  readonly endFrameId: string | null;
  readonly contactFrameIds: readonly string[];
}

export type RallyTimeFrame = IndexedFrame & { readonly timeUs: number };

interface RallyRange {
  readonly start: RallyTimeFrame;
  readonly end: RallyTimeFrame;
}

interface Contact {
  readonly frame: RallyTimeFrame;
  readonly speedKmh: number | null;
}

export interface RallyStrokes {
  readonly range: RallyRange | null;
  readonly contacts: readonly Contact[];
  readonly frames: ReadonlyMap<string, RallyTimeFrame>;
}

export interface RallyStrokeMetrics {
  readonly elapsedUs: number | null;
  readonly strokeCount: number | null;
  readonly speedKmh: number | null;
}

function rallyTime(frame: IndexedFrame | undefined, timeline: FrameTimeline): number | null {
  if (!frame || hasBlockingTimingIssue(frame)) return null;
  if (timeline === 'presentation') {
    return Number.isSafeInteger(frame.presentationUs) && frame.presentationUs >= 0 ? frame.presentationUs : null;
  }
  return frame.exposure === 'distinct' && frame.captureUs !== null &&
    Number.isSafeInteger(frame.captureUs) && frame.segmentId ? frame.captureUs : null;
}

export function isRallyTimeFrame(frame: IndexedFrame | undefined, timeline: FrameTimeline = 'capture'): boolean {
  return rallyTime(frame, timeline) !== null;
}

function rallyRange(
  marks: RallyStrokeMarks, frames: readonly IndexedFrame[], timeline: FrameTimeline,
): { range: RallyRange; timed: readonly RallyTimeFrame[] } | null {
  const startIndex = frames.findIndex(({ id }) => id === marks.startFrameId);
  const endIndex = frames.findIndex(({ id }) => id === marks.endFrameId);
  if (startIndex < 0 || endIndex <= startIndex) return null;
  const start = frames[startIndex];
  const between = frames.slice(startIndex, endIndex + 1);
  if (between.some((frame) => timeline === 'capture'
    ? blocksCaptureRange(frame, start.segmentId)
    : hasBlockingTimingIssue(frame))) return null;
  const timed = between.flatMap((frame) => {
    const timeUs = rallyTime(frame, timeline);
    return timeUs === null ? [] : [{ ...frame, timeUs }];
  });
  const first = timed[0];
  const last = timed[timed.length - 1];
  if (first?.id !== start.id || last?.id !== frames[endIndex].id ||
    timed.some((frame, index) => index > 0 && frame.timeUs <= timed[index - 1].timeUs)) return null;
  return { range: { start: first, end: last }, timed };
}

function measuredSpeeds(reviews: readonly ShotReview[]): Map<string, number | null> {
  const speeds = new Map<string, number | null>();
  for (const { candidate, measurement, issues } of reviews) {
    if (!measurement || candidate.reviewState !== 'reviewed' || !candidate.impact ||
        candidate.impact.evidence === 'ambiguous' || issues.some(({ severity }) => severity === 'blocking') ||
        !Number.isFinite(measurement.nominalKmh) || measurement.nominalKmh <= 0) continue;
    const { afterFrameId } = candidate.impact;
    speeds.set(afterFrameId, speeds.has(afterFrameId) ? null : measurement.nominalKmh);
  }
  return speeds;
}

export function analyzeStrokes(
  marks: RallyStrokeMarks, frames: readonly IndexedFrame[], reviews: readonly ShotReview[],
  timeline: FrameTimeline = 'capture',
): RallyStrokes {
  const bounded = rallyRange(marks, frames, timeline);
  const timedFrames = new Map(bounded?.timed.map((frame) => [frame.id, frame]));
  const speeds = measuredSpeeds(timeline === 'capture' ? reviews : []);
  const contacts = Array.from(new Set(marks.contactFrameIds)).flatMap((id) => {
    const frame = timedFrames.get(id);
    return frame ? [{ frame, speedKmh: speeds.get(id) ?? null }] : [];
  }).sort((left, right) => left.frame.timeUs - right.frame.timeUs);
  return { range: bounded?.range ?? null, contacts, frames: timedFrames };
}

export function strokeMetricsAt(analysis: RallyStrokes, frameId: string): RallyStrokeMetrics {
  const { range, contacts, frames } = analysis;
  const frame = frames.get(frameId);
  const contact = frame ? contacts.findLastIndex((entry) => entry.frame.timeUs <= frame.timeUs) : -1;
  return {
    elapsedUs: range && frame ? frame.timeUs - range.start.timeUs : null,
    strokeCount: frame ? contact + 1 : null,
    speedKmh: contacts[contact]?.speedKmh ?? null,
  };
}
