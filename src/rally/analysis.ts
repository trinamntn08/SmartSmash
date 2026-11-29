import type { MediaTimeline } from '../media/contracts';
import type { IndexedFrame, Matrix3, Point, Quad, ShotReview } from '../measurement/contracts';
import { fitHomography, invertMatrix3, projectPoint } from '../measurement/geometry';

export const doublesCourt = { widthM: 6.1, lengthM: 13.4 } as const;
export const courtCornerLabels = ['Near left', 'Near right', 'Far right', 'Far left'] as const;
export const maxGroundGapUs = 500_000;
const trailDurationUs = 2_000_000;

export interface GroundMark {
  readonly frameId: string;
  readonly pointPx: Point | null;
}

export interface RallyPlayer {
  readonly id: string;
  readonly name: string;
  readonly marks: readonly GroundMark[];
}

export interface RallyDraft {
  readonly startFrameId: string | null;
  readonly endFrameId: string | null;
  readonly contactFrameIds: readonly string[];
  readonly courtCorners: Quad<Point> | null;
  readonly players: readonly RallyPlayer[];
}

type RallyTimeFrame = IndexedFrame & { readonly timeUs: number };

interface RallyRange {
  readonly start: RallyTimeFrame;
  readonly end: RallyTimeFrame;
}

interface Contact {
  readonly frame: RallyTimeFrame;
  readonly speedKmh: number | null;
}

interface ProjectedMark {
  readonly time: number;
  readonly pointPx: Point | null;
  readonly pointM: Point | null;
}

interface TrackEdge {
  readonly fromTime: number;
  readonly toTime: number;
  readonly from: Point;
  readonly to: Point;
  readonly distanceM: number;
  readonly earlierDistanceM: number;
  readonly earlierTimeUs: number;
}

interface PlayerTrack {
  readonly id: string;
  readonly name: string;
  readonly marks: readonly ProjectedMark[];
  readonly edges: readonly TrackEdge[];
}

export interface RallyAnalysis {
  readonly range: RallyRange | null;
  readonly contacts: readonly Contact[];
  readonly frames: ReadonlyMap<string, RallyTimeFrame>;
  readonly tracks: readonly PlayerTrack[];
  readonly toSource: Matrix3 | null;
}

export interface RallyPlayerView {
  readonly id: string;
  readonly name: string;
  readonly pointPx: Point | null;
  readonly pointM: Point | null;
  readonly trailM: readonly (readonly Point[])[];
  readonly distanceM: number | null;
  readonly coverage: number | null;
}

export interface RallyFrameView {
  readonly elapsedUs: number | null;
  readonly strokeCount: number | null;
  readonly speedKmh: number | null;
  readonly players: readonly RallyPlayerView[];
}

export function calibrateCourt(corners: Quad<Point>): Matrix3 | null {
  return fitHomography(corners, [
    { x: 0, y: 0 }, { x: doublesCourt.widthM, y: 0 },
    { x: doublesCourt.widthM, y: doublesCourt.lengthM }, { x: 0, y: doublesCourt.lengthM },
  ]);
}

function blockingTiming(frame: IndexedFrame): boolean {
  return frame.issues.some(({ stage, severity }) => stage === 'timing' && severity === 'blocking');
}

function rallyTime(frame: IndexedFrame | undefined, timeline: MediaTimeline): number | null {
  if (!frame || blockingTiming(frame)) return null;
  if (timeline === 'presentation') {
    return Number.isSafeInteger(frame.presentationUs) && frame.presentationUs >= 0 ? frame.presentationUs : null;
  }
  return frame.exposure === 'distinct' && frame.captureUs !== null &&
    Number.isSafeInteger(frame.captureUs) && frame.segmentId ? frame.captureUs : null;
}

export function isRallyTimeFrame(frame: IndexedFrame | undefined, timeline: MediaTimeline = 'capture'): boolean {
  return rallyTime(frame, timeline) !== null;
}

function rallyRange(
  draft: RallyDraft, frames: readonly IndexedFrame[], timeline: MediaTimeline,
): { range: RallyRange; timed: readonly RallyTimeFrame[] } | null {
  const startIndex = frames.findIndex(({ id }) => id === draft.startFrameId);
  const endIndex = frames.findIndex(({ id }) => id === draft.endFrameId);
  if (startIndex < 0 || endIndex <= startIndex) return null;
  const start = frames[startIndex];
  const between = frames.slice(startIndex, endIndex + 1);
  if (between.some((frame) => blockingTiming(frame) || (timeline === 'capture' && frame.segmentId !== start.segmentId))) return null;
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

function courtSide(matrix: Matrix3, point: Point): number {
  return Math.sign(matrix[6] * point.x + matrix[7] * point.y + matrix[8]);
}

function playerTrack(
  player: RallyPlayer, frames: ReadonlyMap<string, RallyTimeFrame>, toCourt: Matrix3 | null, side: number,
): PlayerTrack {
  const projected = new Map<string, ProjectedMark>();
  for (const { frameId, pointPx } of player.marks) {
    const frame = frames.get(frameId);
    if (!frame) continue;
    const pointM = pointPx && toCourt && courtSide(toCourt, pointPx) === side ? projectPoint(toCourt, pointPx) : null;
    projected.set(frameId, { time: frame.timeUs, pointPx, pointM });
  }
  const marks = Array.from(projected.values()).sort((left, right) => left.time - right.time);
  const edges: TrackEdge[] = [];
  let distanceM = 0;
  let timeUs = 0;
  for (let index = 1; index < marks.length; index++) {
    const from = marks[index - 1];
    const to = marks[index];
    const gap = to.time - from.time;
    if (!from.pointM || !to.pointM || gap > maxGroundGapUs) continue;
    const length = Math.hypot(to.pointM.x - from.pointM.x, to.pointM.y - from.pointM.y);
    if (!Number.isFinite(distanceM + length)) continue;
    edges.push({
      fromTime: from.time, toTime: to.time, from: from.pointM, to: to.pointM, distanceM: length,
      earlierDistanceM: distanceM, earlierTimeUs: timeUs,
    });
    distanceM += length;
    timeUs += gap;
  }
  return { id: player.id, name: player.name, marks, edges };
}

export function analyzeRally(
  draft: RallyDraft, frames: readonly IndexedFrame[], reviews: readonly ShotReview[],
  timeline: MediaTimeline = 'capture',
): RallyAnalysis {
  const bounded = rallyRange(draft, frames, timeline);
  const rallyFrames = new Map(bounded?.timed.map((frame) => [frame.id, frame]));
  const speeds = measuredSpeeds(timeline === 'capture' ? reviews : []);
  const contacts = Array.from(new Set(draft.contactFrameIds)).flatMap((id) => {
    const frame = rallyFrames.get(id);
    return frame ? [{ frame, speedKmh: speeds.get(id) ?? null }] : [];
  }).sort((left, right) => left.frame.timeUs - right.frame.timeUs);
  const toCourt = draft.courtCorners ? calibrateCourt(draft.courtCorners) : null;
  const side = toCourt && draft.courtCorners ? courtSide(toCourt, draft.courtCorners[0]) : 0;
  return {
    range: bounded?.range ?? null, contacts, frames: rallyFrames, toSource: toCourt ? invertMatrix3(toCourt) : null,
    tracks: draft.players.map((player) => playerTrack(player, rallyFrames, toCourt, side)),
  };
}

function interpolate(edge: TrackEdge, time: number): Point {
  const fraction = (time - edge.fromTime) / (edge.toTime - edge.fromTime);
  return {
    x: edge.from.x + (edge.to.x - edge.from.x) * fraction,
    y: edge.from.y + (edge.to.y - edge.from.y) * fraction,
  };
}

function recentTrail(edges: readonly TrackEdge[], time: number): Point[][] {
  const cutoff = time - trailDurationUs;
  const paths: Point[][] = [];
  let endTime: number | null = null;
  for (const edge of edges) {
    if (edge.fromTime >= time) break;
    if (edge.toTime <= cutoff) continue;
    const start = Math.max(edge.fromTime, cutoff);
    const end = Math.min(edge.toTime, time);
    if (endTime !== start) paths.push([interpolate(edge, start)]);
    paths.at(-1)!.push(interpolate(edge, end));
    endTime = end;
  }
  return paths;
}

function playerView(
  track: PlayerTrack, range: RallyRange | null, frame: RallyTimeFrame | undefined, toSource: Matrix3 | null,
): RallyPlayerView {
  const { id, name } = track;
  if (!range || !frame) {
    return { id, name, pointPx: null, pointM: null, trailM: [], distanceM: null, coverage: null };
  }
  const time = frame.timeUs;
  const atFrame = track.marks.find((mark) => mark.time === time);
  const edge = track.edges.findLast(({ fromTime }) => fromTime < time);
  const hasPosition = edge && time <= edge.toTime;
  const pointM = atFrame ? atFrame.pointM : hasPosition ? interpolate(edge, time) : null;
  const pointPx = atFrame ? atFrame.pointPx : pointM && toSource ? projectPoint(toSource, pointM) : null;
  const elapsedUs = time - range.start.timeUs;
  const duration = edge ? Math.min(time, edge.toTime) - edge.fromTime : 0;
  const distanceM = edge ? edge.earlierDistanceM + edge.distanceM * duration / (edge.toTime - edge.fromTime) : null;
  const coverage = edge && elapsedUs > 0 ? (edge.earlierTimeUs + duration) / elapsedUs : null;
  return { id, name, pointM, pointPx, distanceM, coverage, trailM: recentTrail(track.edges, time) };
}

export function rallyFrame(analysis: RallyAnalysis, frameId: string): RallyFrameView {
  const { range, contacts, frames, tracks, toSource } = analysis;
  const frame = frames.get(frameId);
  const contact = frame ? contacts.findLastIndex((entry) => entry.frame.timeUs <= frame.timeUs) : -1;
  return {
    elapsedUs: range && frame ? frame.timeUs - range.start.timeUs : null,
    strokeCount: frame ? contact + 1 : null,
    speedKmh: contacts[contact]?.speedKmh ?? null,
    players: tracks.map((track) => playerView(track, range, frame, toSource)),
  };
}
