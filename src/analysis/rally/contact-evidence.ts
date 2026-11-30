import type { Point } from '../../geometry/projective';
import type { ActivePlayAnalysis } from './active-play';
import type { ContactAnalysis, ContactEvent } from './replay-measurements';

interface ObservedPoint extends Point {
  readonly timeUs: number;
  readonly frameId: string;
}

interface ContactContext {
  readonly side: ContactEvent['side'];
  readonly playerMotion: boolean;
  readonly audio: boolean;
}

const FRAME_US = 33_333;
const MAX_SUPPORT_GAP_US = 80_000;

function velocity(points: readonly ObservedPoint[], timeUs: number) {
  if (points.length < 2) return null;
  const start = points[0];
  const end = points[points.length - 1];
  if (points.some((point, index) => index > 0 && (point.timeUs <= points[index - 1].timeUs
    || point.timeUs - points[index - 1].timeUs > MAX_SUPPORT_GAP_US))) return null;
  const elapsed = end.timeUs - start.timeUs;
  const vx = (end.x - start.x) * FRAME_US / elapsed;
  const vy = (end.y - start.y) * FRAME_US / elapsed;
  const positionAt = (time: number) => ({
    x: start.x + vx * (time - start.timeUs) / FRAME_US,
    y: start.y + vy * (time - start.timeUs) / FRAME_US,
  });
  const residual = Math.max(...points.map((point) => {
    const projected = positionAt(point.timeUs);
    return Math.hypot(point.x - projected.x, point.y - projected.y);
  }));
  return { vx, vy, position: positionAt(timeUs), residual, speed: Math.hypot(vx, vy) };
}

/** Test the join between observed incoming and outgoing shuttle segments in source image space. */
export function returnContact(
  track: readonly ObservedPoint[], pivot: number, context: ContactContext,
): ContactEvent | null {
  if (pivot < 2 || pivot + 2 >= track.length || !context.side || (!context.playerMotion && !context.audio)) return null;
  const center = track[pivot];
  const prior = track[pivot - 1];
  const next = track[pivot + 1];
  const beforeGap = center.timeUs - prior.timeUs;
  const afterGap = next.timeUs - center.timeUs;
  if (!(beforeGap > 0 && beforeGap <= MAX_SUPPORT_GAP_US && afterGap > 0 && afterGap <= MAX_SUPPORT_GAP_US)) return null;
  const incoming = velocity(track.slice(Math.max(0, pivot - 3), pivot), center.timeUs);
  const outgoing = velocity(track.slice(pivot + 1, pivot + 4), center.timeUs);
  if (!incoming || !outgoing) return null;
  const speed = Math.max(incoming.speed, outgoing.speed);
  const smallerSpeed = Math.min(incoming.speed, outgoing.speed);
  if (smallerSpeed < 1.25 || speed < 3.75) return null;
  const radius = 3 + speed * 0.55;
  const miss = Math.max(incoming.residual, outgoing.residual,
    Math.hypot(incoming.position.x - center.x, incoming.position.y - center.y),
    Math.hypot(outgoing.position.x - center.x, outgoing.position.y - center.y));
  if (miss > radius) return null;
  const change = Math.hypot(incoming.vx - outgoing.vx, incoming.vy - outgoing.vy);
  const abrupt = change >= Math.max(4, speed * 0.78);
  const acceleration = outgoing.speed >= incoming.speed * 1.8 && outgoing.speed - incoming.speed >= 3.75;
  if (!abrupt && !acceleration) return null;
  // A typical landing slows to a stop. Undirected audio alone needs a stronger turn near a player.
  if (!context.playerMotion && (!abrupt || change < speed * 1.15)) return null;

  return {
    timeUs: center.timeUs, frameId: center.frameId,
    earliestUs: Math.round((prior.timeUs + center.timeUs) / 2),
    latestUs: Math.round((center.timeUs + next.timeUs) / 2),
    kind: 'return', side: context.side, confidence: context.playerMotion && context.audio ? 'high' : 'medium',
    evidence: ['Observed flight changes near a player',
      ...(context.playerMotion ? ['Upper-body motion'] : []), ...(context.audio ? ['Nearby audio transient'] : [])],
  };
}

function supportRank(event: ContactEvent) {
  return (event.kind === 'serve' ? 4 : 0) + (event.confidence === 'high' ? 2 : 0);
}

/** Attach events only to reviewed play and merge overlapping evidence for the same strike. */
export function buildContactAnalysis(
  analysis: ActivePlayAnalysis, candidates: readonly ContactEvent[],
  qualification: ContactAnalysis['qualification'] = 'development',
): ContactAnalysis {
  const { intervals, gaps, reviewedThroughUs, complete } = analysis;
  const events: ContactEvent[] = [];
  let rallyIndex = 0;
  let priorRallyIndex = -1;
  const missing = [
    ...gaps.map(({ startUs }) => startUs),
    ...intervals.flatMap(({ start, end, gaps: rallyGaps }) => [
      ...(start.confidence === 'missing' ? [start.timeUs] : []),
      ...(complete && end.confidence === 'missing' ? [end.timeUs] : []),
      ...rallyGaps.map(({ startUs }) => startUs),
    ]),
  ];
  const partialFromUs = missing.reduce<number | null>((first, timeUs) => first === null ? timeUs : Math.min(first, timeUs), null);

  for (const event of candidates) {
    if (reviewedThroughUs === null || event.timeUs > reviewedThroughUs) break;
    while (rallyIndex < intervals.length && event.timeUs > intervals[rallyIndex].end.timeUs) rallyIndex++;
    const interval = intervals[rallyIndex];
    const containsEvent = ({ startUs, endUs }: { startUs: number; endUs: number }) => startUs < event.timeUs && event.timeUs < endUs;
    if (!interval || event.timeUs < interval.start.timeUs || gaps.some(containsEvent) || interval.gaps.some(containsEvent)) continue;
    const prior = events.at(-1);
    if (prior && priorRallyIndex === rallyIndex && prior.latestUs >= event.earliestUs
      && (prior.side === null || event.side === null || prior.side === event.side)) {
      if (supportRank(event) > supportRank(prior)) events[events.length - 1] = event;
    } else {
      events.push(event);
      priorRallyIndex = rallyIndex;
    }
  }

  return { qualification, reviewedThroughUs, complete, partialFromUs, events };
}
