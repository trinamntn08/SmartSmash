import { distance, invertMatrix3, projectPoint, type Point, type Quad } from '../../geometry/projective';
import { calibrateCourt, courtMidpointY, doublesCourt } from '../court/court-geometry';
import { buildCourtTracks, playerMovementAt, type CourtTracks } from './player-movement';
import { createPlayerIdentityMatcher, type IdentityObservation, type PlayerAppearance, type PlayerIdentityMatcher } from './player-identity';

export interface PlayerDetection extends PlayerAppearance {
  readonly groundPx: Point;
  readonly headPx?: Point;
  readonly confidence: number;
}

export interface PlayerDetectionFrame {
  readonly frameId: string;
  readonly timeUs: number;
  readonly players: readonly PlayerDetection[];
  readonly cutBefore?: boolean;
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

interface Observation extends IdentityObservation {
  readonly frameId: string;
  readonly headPx?: Point;
}

interface TrackMark extends Observation {
  readonly breakBefore: boolean;
}

interface Track {
  readonly id: string;
  readonly marks: TrackMark[];
  needsBreak: boolean;
}

interface DetectionBatch {
  readonly timeUs: number;
  readonly cutBefore: boolean;
  readonly detections: readonly CourtDetection[];
}

interface CourtDetection extends PlayerDetection {
  readonly frameId: string;
  readonly timeUs: number;
  readonly groundM: Point;
}

type ShirtChroma = readonly [number, number];

interface Lineup {
  readonly tracks: Track[];
  signature: ShirtChroma | null;
  durationUs: number;
}

const trackingLimits = {
  duplicateRadiusM: 0.42,
  profileIsolationM: 0.95,
  seedConfidence: 0.44,
  seedIsolationM: 0.85,
  lineupWindowUs: 4_000_000,
  lineupAbsenceUs: 1_250_000,
  lineupMinConfidence: 0.42,
  lineupMinSamples: 6,
  lineupChangeGap: 0.24,
  returningLineupGap: 0.14,
  minTrackMarks: 6,
  minLineupCoverage: 0.25,
} as const;

function append(track: Track, mark: Observation) {
  const previous = track.marks.at(-1);
  track.marks.push({ ...mark, breakBefore: track.needsBreak || (previous !== undefined && previous.segment !== mark.segment) });
  track.needsBreak = false;
}

function updateTracks(
  tracks: Track[], detections: readonly Observation[], newId: () => string, matcher: PlayerIdentityMatcher,
) {
  const matches = matcher.match(tracks.map(({ id, marks, needsBreak }) => ({
    id, latest: marks.at(-1)!, earlier: marks.at(-2), needsBreak,
  })), detections);
  const used = new Set<number>();
  function accept(track: Track, index: number) {
    const detection = detections[index];
    append(track, detection);
    // Overlapping boxes can include the teammate.
    if (detections.every((mark, other) => index === other ||
      distance(mark.groundM, detection.groundM) >= trackingLimits.profileIsolationM)) {
      matcher.recordAppearance(track.id, detection);
    }
  }
  for (const [index, match] of matches.entries()) {
    const track = tracks[index];
    if (match.status === 'ambiguous') track.needsBreak = true;
    if (match.status === 'matched') {
      used.add(match.observationIndex);
      accept(track, match.observationIndex);
    }
  }

  // A new teammate needs its own isolated detection alongside every existing track.
  if (used.size !== tracks.length) return;
  for (const [index, detection] of detections.entries()) {
    if (tracks.length === 2) break;
    if (used.has(index) || detection.confidence < trackingLimits.seedConfidence) continue;
    if (tracks.some(({ marks }) => distance(marks.at(-1)!.groundM, detection.groundM) < trackingLimits.seedIsolationM)) continue;
    const track: Track = { id: newId(), marks: [], needsBreak: false };
    accept(track, index);
    tracks.push(track);
  }
}

function filteredPoints(marks: readonly TrackMark[]): Point[] {
  let last: Point | null = null;
  return marks.map((mark, index) => {
    const before = marks[index - 1];
    const after = marks[index + 1];
    // Filter a three-observation window within a contiguous track. Leave either side of a gap independent.
    const adjacent = before && after && !mark.breakBefore && !after.breakBefore && after.timeUs - before.timeUs <= 370_000;
    const point = adjacent ? {
      x: (before.groundM.x + 2 * mark.groundM.x + after.groundM.x) / 4,
      y: (before.groundM.y + 2 * mark.groundM.y + after.groundM.y) / 4,
    } : mark.groundM;
    if (last && before && !mark.breakBefore && mark.timeUs - before.timeUs <= 250_000 && distance(last, point) < 0.09) return last;
    last = point;
    return point;
  });
}

function median(values: number[]): number {
  values.sort((left, right) => left - right);
  return values[Math.floor(values.length / 2)];
}

function lineupSignature(batches: readonly DetectionBatch[], begin: number, direction: -1 | 1, cutUs: number): ShirtChroma | null {
  const greenRed: number[] = [];
  const blueRed: number[] = [];
  for (let i = begin; i >= 0 && i < batches.length && Math.abs(batches[i].timeUs - cutUs) <= trackingLimits.lineupWindowUs; i += direction) {
    const boundary = direction === 1 ? i : i + 1;
    if (i !== begin && batches[boundary].cutBefore) break;
    for (const { shirt, confidence } of batches[i].detections) {
      if (!shirt || confidence < trackingLimits.lineupMinConfidence) continue;
      greenRed.push(shirt[1] - shirt[0]);
      blueRed.push(shirt[2] - shirt[0]);
    }
  }
  return greenRed.length >= trackingLimits.lineupMinSamples ? [median(greenRed), median(blueRed)] : null;
}

function chromaGap(left: ShirtChroma, right: ShirtChroma): number {
  return Math.hypot(left[0] - right[0], left[1] - right[1]);
}

export function createPlayerTracker(
  corners: Quad<Point>, startUs: number,
  { createMatcher = createPlayerIdentityMatcher, netY = courtMidpointY }: {
    createMatcher?: () => PlayerIdentityMatcher;
    netY?: number;
  } = {},
) {
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  if (!toCourt || !toSource) return null;
  const matcher = createMatcher();
  const times = new Map<string, { timeUs: number }>();
  const batches: DetectionBatch[] = [];
  const addFrame = ({ frameId, timeUs, players, cutBefore }: PlayerDetectionFrame) => {
    times.set(frameId, { timeUs });
    const detections: CourtDetection[] = [];
    for (const player of [...players].sort((first, second) => second.confidence - first.confidence)) {
      const point = projectPoint(toCourt, player.groundPx);
      if (!point || point.x < -0.55 || point.x > doublesCourt.widthM + 0.55 || point.y < -0.75 || point.y >= netY) continue;
      if (detections.some(({ groundM }) => distance(groundM, point) < trackingLimits.duplicateRadiusM)) continue;
      detections.push({ ...player, groundM: point, frameId, timeUs });
    }
    detections.sort((first, second) => first.groundM.x - second.groundM.x);
    batches.push({ timeUs, cutBefore: cutBefore ?? false, detections });
  };

  let active: Lineup = { tracks: [], signature: null, durationUs: 0 };
  const lineups = [active];
  let lineupStartUs = startUs;
  let latestId = 0;
  const newId = () => String(++latestId);
  let segment = 0;
  let lastVisibleIndex: number | null = null;
  let processed = 0;

  const snapshot = (requestedEndUs: number, complete = false): AutomaticPlayersResult => {
    for (; processed < batches.length; processed++) {
      const index = processed;
      const { timeUs, cutBefore, detections } = batches[index];
      const visible = detections.some(({ confidence, shirt }) => shirt && confidence >= trackingLimits.lineupMinConfidence);
      const afterAbsence = visible && lastVisibleIndex !== null &&
        timeUs - batches[lastVisibleIndex].timeUs >= trackingLimits.lineupAbsenceUs;
      if (cutBefore || afterAbsence) {
        const beforeIndex = cutBefore ? index - 1 : lastVisibleIndex!;
        const before = lineupSignature(batches, beforeIndex, -1, batches[beforeIndex]?.timeUs ?? timeUs);
        // A cut or return from absence can change IDs. Wait until the existing lookahead is complete.
        if (!complete && before && batches.at(-1)!.timeUs - timeUs < trackingLimits.lineupWindowUs &&
          !batches.slice(index + 1).some((batch) => batch.cutBefore)) break;
        const after = lineupSignature(batches, index, 1, timeUs);
        const differentLineup = before && after && chromaGap(before, after) >= trackingLimits.lineupChangeGap;
        if (cutBefore || differentLineup) segment++;
        if (cutBefore) lastVisibleIndex = null;
        if (differentLineup) {
          active.durationUs += timeUs - lineupStartUs;
          active.signature = before;
          const returning = lineups.filter((lineup) => lineup !== active && lineup.signature &&
            chromaGap(lineup.signature, after) < trackingLimits.returningLineupGap);
          active = returning.length === 1 ? returning[0] : { tracks: [], signature: after, durationUs: 0 };
          if (!lineups.includes(active)) lineups.push(active);
          lineupStartUs = timeUs;
        }
      }
      if (visible) lastVisibleIndex = index;
      updateTracks(active.tracks, detections.map((detection) => ({ ...detection, segment })), newId, matcher);
    }
    const endUs = processed === batches.length ? requestedEndUs : batches[processed - 1]?.timeUs ?? startUs;
    if (endUs <= startUs) return { status: 'unavailable', reason: 'insufficient-evidence' };
    const durationById = new Map(lineups.flatMap((lineup) => {
      const durationUs = lineup.durationUs + (lineup === active ? endUs - lineupStartUs : 0);
      return lineup.tracks.map(({ id }) => [id, durationUs] as const);
    }));
    const players = lineups.flatMap(({ tracks }) => tracks).filter(({ marks }) => marks.length >= trackingLimits.minTrackMarks).map((track) => {
      const smoothed = filteredPoints(track.marks);
      return {
        id: track.id, name: `Player ${track.id}`,
        marks: track.marks.map(({ frameId, breakBefore, headPx }, index) => ({
          frameId, breakBefore, pointPx: projectPoint(toSource, smoothed[index]), ...(headPx && { headPx }),
        })),
      };
    });
    const tracks = buildCourtTracks(players, times, corners);
    const supported = playerMovementAt(tracks, startUs, endUs).filter(({ id, coverage }) =>
      (coverage ?? 0) * (endUs - startUs) >= trackingLimits.minLineupCoverage * durationById.get(id)!);
    if (!supported.length) return { status: 'unavailable', reason: 'insufficient-evidence' };
    const eligibleIds = new Set(supported.map(({ id }) => id));
    return { status: 'tracked', tracks: { ...tracks, tracks: tracks.tracks.filter(({ id }) => eligibleIds.has(id)) }, startUs, endUs };
  };

  return { addFrame, snapshot };
}

export function assemblePlayerTracks(
  corners: Quad<Point>, frames: readonly PlayerDetectionFrame[], startUs: number, endUs: number,
  createMatcher: () => PlayerIdentityMatcher = createPlayerIdentityMatcher,
): AutomaticPlayersResult {
  const tracker = createPlayerTracker(corners, startUs, { createMatcher });
  if (!tracker || endUs <= startUs) return { status: 'unavailable', reason: 'insufficient-evidence' };
  for (const frame of frames) {
    if (frame.timeUs >= startUs && frame.timeUs <= endUs) tracker.addFrame(frame);
  }
  return tracker.snapshot(endUs, true);
}
