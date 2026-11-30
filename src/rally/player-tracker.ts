import { distance, invertMatrix3, projectPoint, type Point, type Quad } from '../geometry/projective';
import { buildCourtTracks, calibrateCourt, doublesCourt, playerMovementAt, type CourtTracks } from './court';

type Appearance = readonly [number, number, number];

export interface PlayerDetection {
  readonly groundPx: Point;
  readonly shirt: Appearance | null;
  readonly confidence: number;
}

export interface PlayerDetectionFrame {
  readonly frameId: string;
  readonly timeUs: number;
  readonly players: readonly PlayerDetection[];
}

export interface TrackedPlayers {
  readonly status: 'tracked';
  readonly tracks: CourtTracks;
  readonly startUs: number;
  readonly endUs: number;
}

export type AutomaticPlayersResult =
  | TrackedPlayers
  | { readonly status: 'unavailable'; readonly reason: 'insufficient-evidence' | 'model-unavailable' };

interface Observation extends PlayerDetection {
  readonly groundM: Point;
  readonly frameId: string;
  readonly timeUs: number;
}

interface Track {
  readonly id: string;
  readonly marks: Observation[];
  shirt: Appearance | null;
}

function appearanceGap(left: Appearance | null, right: Appearance | null): number | null {
  return left && right ? Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]) : null;
}

function matchCost(track: Track, observation: Observation): number {
  const previous = track.marks.at(-1)!;
  const seconds = (observation.timeUs - previous.timeUs) / 1_000_000;
  const traveled = distance(previous.groundM, observation.groundM);
  const colorGap = appearanceGap(track.shirt, observation.shirt);
  if (seconds > 1.25 && (colorGap === null || colorGap > 0.23) && traveled > 1.1) return Infinity;
  const earlier = track.marks.at(-2);
  const elapsedUs = earlier ? previous.timeUs - earlier.timeUs : 0;
  const extrapolation = elapsedUs > 0 && elapsedUs <= 350_000 && seconds < 0.4
    ? Math.min(1, seconds * 1_000_000 / elapsedUs) * 0.75 : 0;
  const predicted = earlier && extrapolation > 0 ? {
    x: previous.groundM.x + (previous.groundM.x - earlier.groundM.x) * extrapolation,
    y: previous.groundM.y + (previous.groundM.y - earlier.groundM.y) * extrapolation,
  } : previous.groundM;
  const tolerance = Math.min(4.2, 0.55 + 5.5 * seconds);
  if (traveled > tolerance) return Infinity;
  return distance(predicted, observation.groundM) / tolerance + (colorGap ?? 0.10) * 1.25 + (1 - observation.confidence) * 0.12;
}

function assign(tracks: readonly Track[], observations: readonly Observation[]): number[] {
  const costs = tracks.map((track) => observations.map((observation) => matchCost(track, observation)));
  let bestScore = Infinity;
  let best: number[] = [];
  const search = (selected: number[], score: number) => {
    if (score >= bestScore) return;
    if (selected.length === tracks.length) {
      bestScore = score;
      best = selected;
      return;
    }
    search([...selected, -1], score + 0.94);
    for (const [index, cost] of costs[selected.length].entries()) {
      if (!selected.includes(index)) search([...selected, index], score + cost);
    }
  };
  search([], 0);
  return best;
}

function append(track: Track, mark: Observation) {
  track.marks.push(mark);
  if (mark.shirt) {
    const old = track.shirt;
    track.shirt = old
      ? [0.88 * old[0] + 0.12 * mark.shirt[0], 0.88 * old[1] + 0.12 * mark.shirt[1], 0.88 * old[2] + 0.12 * mark.shirt[2]]
      : mark.shirt;
  }
}

function updateTracks(tracks: Track[], detections: readonly Observation[]) {
  const assignments = assign(tracks, detections);
  for (const [index, selected] of assignments.entries()) {
    if (selected >= 0) append(tracks[index], detections[selected]);
  }
  for (const [index, detection] of detections.entries()) {
    if (tracks.length === 2) break;
    if (assignments.includes(index) || detection.confidence < 0.44) continue;
    if (tracks.some(({ marks }) => distance(marks.at(-1)!.groundM, detection.groundM) < 0.85)) continue;
    tracks.push({ id: String(tracks.length + 1), marks: [detection], shirt: detection.shirt });
  }
}

function filteredPoints(marks: readonly Observation[]): Point[] {
  let last: Point | null = null;
  return marks.map((mark, index) => {
    const before = marks[index - 1];
    const after = marks[index + 1];
    // Filter a three-observation window within a contiguous track. Leave either side of a gap independent.
    const adjacent = before && after && after.timeUs - before.timeUs <= 370_000;
    const point = adjacent ? {
      x: (before.groundM.x + 2 * mark.groundM.x + after.groundM.x) / 4,
      y: (before.groundM.y + 2 * mark.groundM.y + after.groundM.y) / 4,
    } : mark.groundM;
    if (last && before && mark.timeUs - before.timeUs <= 250_000 && distance(last, point) < 0.09) return last;
    last = point;
    return point;
  });
}

export function createPlayerTracker(corners: Quad<Point>, startUs: number) {
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  if (!toCourt || !toSource) return null;
  const nearTracks: Track[] = [];
  const netY = doublesCourt.lengthM / 2;
  const times = new Map<string, { timeUs: number }>();

  const addFrame = ({ frameId, timeUs, players }: PlayerDetectionFrame) => {
    times.set(frameId, { timeUs });
    const detections: Observation[] = [];
    for (const player of [...players].sort((first, second) => second.confidence - first.confidence)) {
      const point = projectPoint(toCourt, player.groundPx);
      if (!point || point.x < -0.55 || point.x > doublesCourt.widthM + 0.55 || point.y < -0.75 || point.y >= netY) continue;
      if (detections.some(({ groundM }) => distance(groundM, point) < 0.42)) continue;
      detections.push({ ...player, groundM: point, frameId, timeUs });
    }
    detections.sort((first, second) => first.groundM.x - second.groundM.x);
    updateTracks(nearTracks, detections);
  };

  const snapshot = (endUs: number): AutomaticPlayersResult => {
    if (endUs <= startUs) return { status: 'unavailable', reason: 'insufficient-evidence' };
    const players = nearTracks.filter(({ marks }) => marks.length >= 6).map((track) => {
      const smoothed = filteredPoints(track.marks);
      return {
        id: track.id, name: `Player ${track.id}`,
        marks: track.marks.map(({ frameId }, index) => ({ frameId, pointPx: projectPoint(toSource, smoothed[index]) })),
      };
    });
    const tracks = buildCourtTracks(players, times, corners);
    const supported = playerMovementAt(tracks, startUs, endUs).filter(({ coverage }) => (coverage ?? 0) >= 0.25);
    if (!supported.length) return { status: 'unavailable', reason: 'insufficient-evidence' };
    const eligibleIds = new Set(supported.map(({ id }) => id));
    return { status: 'tracked', tracks: { ...tracks, tracks: tracks.tracks.filter(({ id }) => eligibleIds.has(id)) }, startUs, endUs };
  };

  return { addFrame, snapshot };
}

export function assemblePlayerTracks(
  corners: Quad<Point>, frames: readonly PlayerDetectionFrame[], startUs: number, endUs: number,
): AutomaticPlayersResult {
  const tracker = createPlayerTracker(corners, startUs);
  if (!tracker || endUs <= startUs) return { status: 'unavailable', reason: 'insufficient-evidence' };
  for (const frame of frames) {
    if (frame.timeUs >= startUs && frame.timeUs <= endUs) tracker.addFrame(frame);
  }
  return tracker.snapshot(endUs);
}
