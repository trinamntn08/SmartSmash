import { fitHomography, invertMatrix3, projectPoint } from '../geometry/projective';
import type { Matrix3, Point, Quad } from '../geometry/projective';

export const doublesCourt = { widthM: 6.1, lengthM: 13.4 } as const;
export const courtCornerLabels = ['Near left', 'Near right', 'Far right', 'Far left'] as const;
export const maxGroundGapUs = 500_000;
const trailDurationUs = 2_000_000;

export interface GroundMark {
  readonly frameId: string;
  readonly pointPx: Point | null;
  readonly headPx?: Point;
  readonly breakBefore?: boolean;
}

export interface RallyPlayer {
  readonly id: string;
  readonly name: string;
  readonly marks: readonly GroundMark[];
}

interface ProjectedMark {
  readonly time: number;
  readonly pointPx: Point | null;
  readonly pointM: Point | null;
  readonly headPx?: Point;
  readonly breakBefore?: boolean;
}

interface TrackEdge {
  readonly fromTime: number;
  readonly toTime: number;
  readonly from: Point;
  readonly to: Point;
  readonly heads?: readonly [Point, Point];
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

export interface CourtTracks {
  readonly toSource: Matrix3 | null;
  readonly tracks: readonly PlayerTrack[];
}

export interface RallyPlayerView {
  readonly id: string;
  readonly name: string;
  readonly pointPx: Point | null;
  readonly headPx?: Point | null;
  readonly pointM: Point | null;
  readonly trailM: readonly (readonly Point[])[];
  readonly distanceM: number | null;
  readonly coverage: number | null;
}

export function calibrateCourt(corners: Quad<Point>): Matrix3 | null {
  return fitHomography(corners, [
    { x: 0, y: 0 }, { x: doublesCourt.widthM, y: 0 },
    { x: doublesCourt.widthM, y: doublesCourt.lengthM }, { x: 0, y: doublesCourt.lengthM },
  ]);
}

function courtSide(matrix: Matrix3, point: Point): number {
  return Math.sign(matrix[6] * point.x + matrix[7] * point.y + matrix[8]);
}

function playerTrack(
  player: RallyPlayer, frames: ReadonlyMap<string, { readonly timeUs: number }>, toCourt: Matrix3 | null, side: number,
): PlayerTrack {
  const projected = new Map<string, ProjectedMark>();
  for (const { frameId, pointPx, headPx, breakBefore } of player.marks) {
    const frame = frames.get(frameId);
    if (!frame) continue;
    const pointM = pointPx && toCourt && courtSide(toCourt, pointPx) === side ? projectPoint(toCourt, pointPx) : null;
    projected.set(frameId, { time: frame.timeUs, pointPx, pointM, breakBefore, ...(headPx && { headPx }) });
  }
  const marks = Array.from(projected.values()).sort((left, right) => left.time - right.time);
  const edges: TrackEdge[] = [];
  let distanceM = 0;
  let timeUs = 0;
  for (let index = 1; index < marks.length; index++) {
    const from = marks[index - 1];
    const to = marks[index];
    const gap = to.time - from.time;
    if (!from.pointM || !to.pointM || to.breakBefore || gap > maxGroundGapUs) continue;
    const length = Math.hypot(to.pointM.x - from.pointM.x, to.pointM.y - from.pointM.y);
    if (!Number.isFinite(distanceM + length)) continue;
    edges.push({
      fromTime: from.time, toTime: to.time, from: from.pointM, to: to.pointM, distanceM: length,
      earlierDistanceM: distanceM, earlierTimeUs: timeUs,
      ...(from.headPx && to.headPx && { heads: [from.headPx, to.headPx] }),
    });
    distanceM += length;
    timeUs += gap;
  }
  return { id: player.id, name: player.name, marks, edges };
}

export function buildCourtTracks(
  players: readonly RallyPlayer[], frames: ReadonlyMap<string, { readonly timeUs: number }>,
  corners: Quad<Point> | null,
): CourtTracks {
  const toCourt = corners ? calibrateCourt(corners) : null;
  const side = toCourt && corners ? courtSide(toCourt, corners[0]) : 0;
  return {
    toSource: toCourt ? invertMatrix3(toCourt) : null,
    tracks: players.map((player) => playerTrack(player, frames, toCourt, side)),
  };
}

function interpolate(edge: TrackEdge, time: number, [from, to]: readonly [Point, Point] = [edge.from, edge.to]): Point {
  const fraction = (time - edge.fromTime) / (edge.toTime - edge.fromTime);
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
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
  track: PlayerTrack, rallyStartUs: number | null, time: number | null, toSource: Matrix3 | null,
): RallyPlayerView {
  const { id, name } = track;
  if (rallyStartUs === null || time === null) {
    return { id, name, pointPx: null, pointM: null, trailM: [], distanceM: null, coverage: null };
  }
  const atFrame = track.marks.find((mark) => mark.time === time);
  const edge = track.edges.findLast(({ fromTime }) => fromTime < time);
  const hasPosition = edge && time <= edge.toTime;
  const pointM = atFrame ? atFrame.pointM : hasPosition ? interpolate(edge, time) : null;
  const pointPx = atFrame ? atFrame.pointPx : pointM && toSource ? projectPoint(toSource, pointM) : null;
  const headPx = atFrame ? atFrame.headPx : hasPosition && edge.heads ? interpolate(edge, time, edge.heads) : undefined;
  const elapsedUs = time - rallyStartUs;
  const duration = edge ? Math.min(time, edge.toTime) - edge.fromTime : 0;
  const distanceM = edge ? edge.earlierDistanceM + edge.distanceM * duration / (edge.toTime - edge.fromTime) : null;
  const coverage = edge && elapsedUs > 0 ? (edge.earlierTimeUs + duration) / elapsedUs : null;
  return { id, name, pointM, pointPx, distanceM, coverage, trailM: recentTrail(track.edges, time), ...(headPx && { headPx }) };
}

export function playerMovementAt(court: CourtTracks, rallyStartUs: number | null, timeUs: number | null): readonly RallyPlayerView[] {
  return court.tracks.map((track) => playerView(track, rallyStartUs, timeUs, court.toSource));
}
