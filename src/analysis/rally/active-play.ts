import type { RallyBoundary, ActivePlayGap, DetectedRally, ActivePlayAnalysis, Point, ShuttleTrackSample } from '../badminton';
import type { ContactEvent } from './replay-measurements';

export type { RallyBoundary, ActivePlayGap, DetectedRally, ActivePlayAnalysis } from '../badminton';

export type ActivePlayClock =
  | { readonly status: 'analyzing' }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'estimated' | 'uncertain'; readonly seconds: number };

function supportedTime(endUs: number, startUs: number, gaps: readonly ActivePlayGap[]) {
  let duration = Math.max(0, endUs - startUs);
  for (const gap of gaps) duration -= Math.max(0, Math.min(gap.endUs, endUs) - Math.max(gap.startUs, startUs));
  return Math.max(0, duration);
}

export function activePlayAt(analysis: ActivePlayAnalysis | null, timeUs: number): ActivePlayClock {
  if (!analysis) return { status: 'analyzing' };
  if (analysis.unavailableReason) return { status: 'unavailable', reason: analysis.unavailableReason };
  if (analysis.timeBasis === 'retiming-suspected') {
    return { status: 'unavailable', reason: 'The recording appears retimed. Real active-play duration is unavailable.' };
  }
  if (analysis.timeBasis === 'presentation-only') {
    return { status: 'unavailable', reason: 'This analysis estimates rally intervals on the video timeline.' };
  }
  if (analysis.reviewedThroughUs === null || timeUs > analysis.reviewedThroughUs) {
    return analysis.complete
      ? { status: 'unavailable', reason: 'This frame could not be analyzed.' }
      : { status: 'analyzing' };
  }
  let totalUs = 0;
  for (const rally of analysis.intervals) {
    if (rally.start.timeUs > timeUs) break;
    totalUs += supportedTime(Math.min(timeUs, rally.end.timeUs), rally.start.timeUs, rally.gaps);
  }
  const uncertain = analysis.gaps.some((gap) => gap.startUs <= timeUs && gap.endUs > gap.startUs)
    || analysis.intervals.some((rally) => rally.start.timeUs <= timeUs &&
      (rally.start.confidence === 'missing' || rally.gaps.some((gap) => gap.startUs <= timeUs) ||
       (analysis.complete && rally.end.confidence === 'missing' && rally.end.timeUs <= timeUs)));
  if (uncertain && totalUs === 0) {
    return { status: 'unavailable', reason: 'There is insufficient evidence to time play through this frame.' };
  }
  return { status: uncertain ? 'uncertain' : 'estimated', seconds: totalUs / 1_000_000 };
}

export interface PlayObservation {
  readonly timeUs: number;
  readonly frameId: string;
  readonly visibility: 'reviewable' | 'unresolved' | 'cut';
  readonly shuttle?: true;
  readonly trace?: { readonly point: Point; readonly offset: Point; readonly previousFrameId?: string };
  readonly serve?: readonly string[];
  readonly dead?: readonly string[];
  readonly audio?: true;
  readonly possiblePlay?: true;
  readonly contact?: ContactEvent;
}

const maxShuttleGapUs = 400_000;
const maxSampleGapUs = 115_000;
const quietUs = 500_000;

function boundary(observation: PlayObservation, confidence: RallyBoundary['confidence'], evidence: readonly string[]): RallyBoundary {
  return { timeUs: observation.timeUs, frameId: observation.frameId, confidence, evidence };
}

function appendGap(gaps: ActivePlayGap[], startUs: number, endUs: number, reason: string) {
  if (endUs <= startUs) return;
  const last = gaps.at(-1);
  if (last?.reason === reason && last.endUs === startUs) gaps[gaps.length - 1] = { ...last, endUs };
  else gaps.push({ startUs, endUs, reason });
}

/** Consumes finalized, ordered observations. Lookahead is resolved by the vision stage before calling this. */
export function createActivePlayAccumulator() {
  const finished: DetectedRally[] = [];
  const excluded: ActivePlayGap[] = [];
  const shuttle: ShuttleTrackSample[] = [];
  let segment = 0;
  let state: 'unresolved' | 'between' | 'active' = 'unresolved';
  let previous: PlayObservation | undefined;
  let reviewedThroughUs: number | null = null;
  let quietStart: PlayObservation | undefined;
  let gapStart: number | undefined;
  let gapReason = 'Insufficient shuttle or player visibility';
  let active: { start: RallyBoundary; last: PlayObservation; missed: boolean; gaps: ActivePlayGap[] } | undefined;

  function interval(end: RallyBoundary): DetectedRally {
    const rally = active!;
    const gaps = [...rally.gaps];
    const durationSeconds = supportedTime(end.timeUs, rally.start.timeUs, gaps) / 1_000_000;
    return {
      start: rally.start, end, durationSeconds, realDurationSeconds: durationSeconds,
      completeness: rally.start.confidence === 'missing' || end.confidence === 'missing' || gaps.length > 0
        ? 'partial' : 'complete',
      gaps,
    };
  }

  function close(end: RallyBoundary) {
    if (!active) return;
    if (end.timeUs > active.start.timeUs) finished.push(interval(end));
    active = undefined;
  }

  function observe(next: PlayObservation) {
    const last = previous;
    previous = next;
    const missingSamples = last && next.timeUs - last.timeUs > maxSampleGapUs;
    const interrupted = next.visibility === 'cut' || missingSamples;
    if (next.visibility === 'reviewable' && next.shuttle && next.trace) {
      const { offset, point, previousFrameId } = next.trace;
      if (!last?.trace || last.frameId !== previousFrameId || last.dead || next.serve
        || next.timeUs <= last.timeUs || next.timeUs - last.timeUs > 112_000) segment++;
      shuttle.push({ timeUs: next.timeUs, frameId: next.frameId, offset, point, segment, cutBefore: false });
    } else {
      // Missing samples belong in the coverage denominator and must break the visible trail.
      shuttle.push({ timeUs: next.timeUs, frameId: next.frameId, offset: null, point: null,
        segment: null, cutBefore: next.visibility === 'cut' });
    }
    if (interrupted || next.visibility === 'unresolved') {
      const reason = next.visibility === 'cut' ? 'Camera cut or court reframing'
        : missingSamples ? 'Missing video observations' : 'Insufficient shuttle or player visibility';
      const startUs = active?.last.timeUs ?? last?.timeUs ?? next.timeUs;
      if (active) close(boundary(active.last, 'missing', [reason, 'Last supported shuttle flight']));
      if (gapStart !== undefined) appendGap(excluded, gapStart, startUs, gapReason);
      gapStart = startUs;
      gapReason = reason;
      state = 'unresolved';
      quietStart = undefined;
      reviewedThroughUs = next.timeUs;
      if (!missingSamples || next.visibility !== 'reviewable') return;
    }

    if (active && next.timeUs - active.last.timeUs > maxShuttleGapUs) {
      gapStart = active.last.timeUs;
      gapReason = 'Shuttle disappeared before a dead-shuttle event could be established';
      close(boundary(active.last, 'missing', [gapReason, 'Last supported shuttle flight']));
      state = 'unresolved';
    }

    if (next.shuttle || next.serve) {
      quietStart = undefined;
      if (!active) {
        if (gapStart !== undefined) appendGap(excluded, gapStart, next.timeUs, gapReason);
        gapStart = undefined;
        const start = next.serve
          ? boundary(next, 'medium', next.audio ? [...next.serve, 'Synchronized audio transient'] : next.serve)
          : boundary(next, 'missing', ['First supported shuttle flight']);
        active = { start, last: next, missed: false, gaps: [] };
        state = 'active';
      } else {
        if (active.missed && next.timeUs - active.last.timeUs > maxSampleGapUs) {
          appendGap(active.gaps, active.last.timeUs, next.timeUs, 'Shuttle occlusion or missed observations');
        }
        active.last = next;
        active.missed = false;
      }
      if (next.dead) {
        close(boundary(next, 'medium', next.audio ? [...next.dead, 'Synchronized audio transient'] : next.dead));
        state = 'between';
      }
      reviewedThroughUs = next.timeUs;
      return;
    }

    if (active) {
      active.missed = true;
      quietStart ??= next;
      return;
    }

    if (next.possiblePlay) {
      gapStart ??= last?.timeUs ?? next.timeUs;
      gapReason = 'Player action without a confirmed shuttle track';
      state = 'unresolved';
      quietStart = undefined;
      reviewedThroughUs = next.timeUs;
      return;
    }

    if (state === 'between') {
      reviewedThroughUs = next.timeUs;
      return;
    }

    quietStart ??= next;
    if (next.timeUs - quietStart.timeUs >= quietUs) {
      if (gapStart !== undefined) appendGap(excluded, gapStart, quietStart.timeUs, gapReason);
      gapStart = undefined;
      state = 'between';
      reviewedThroughUs = next.timeUs;
    }
  }

  function snapshot(complete: boolean, retimed: boolean): ActivePlayAnalysis {
    const intervals = [...finished];
    if (active && active.last.timeUs > active.start.timeUs) {
      intervals.push(interval(boundary(active.last, 'missing', [complete ? 'Recording ends before the rally end' : 'Analysis in progress',
        'Last supported shuttle flight'])));
    }
    const gaps = [...excluded];
    const endUs = complete ? previous?.timeUs ?? null : reviewedThroughUs;
    if (endUs !== null) {
      if (gapStart !== undefined) appendGap(gaps, gapStart, endUs, gapReason);
      if (complete && active) appendGap(gaps, active.last.timeUs, endUs, 'Shuttle unobserved at the end of the recording');
      if (complete && !intervals.length && state === 'unresolved' && excluded.length === 0 && gapStart === undefined && quietStart) {
        appendGap(gaps, quietStart.timeUs, endUs, 'Recording too short to establish a between-rally state');
      }
    }
    return {
      schemaVersion: 1,
      ...(shuttle.length && { shuttle: [...shuttle] }),
      intervals: retimed ? intervals.map((rally) => ({ ...rally, realDurationSeconds: null })) : intervals,
      gaps,
      reviewedThroughUs: endUs,
      complete,
      timeBasis: retimed ? 'retiming-suspected' : 'presentation-assumed-real-time',
    };
  }

  return { observe, snapshot };
}
