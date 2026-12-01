import { distance, finitePoint, type Point } from '../src/geometry/projective.ts';
import { distribution } from './benchmark-stats.ts';

interface Frame {
  readonly frameNumber: number;
  readonly timeUs: number;
}

interface PlayerLabel {
  readonly id: string;
  readonly image: Point;
  readonly court?: Point;
}

interface LabelFrame extends Frame {
  readonly players: readonly PlayerLabel[];
}

interface ReplayPlayer {
  readonly track: string;
  readonly image: Point | null;
  readonly court: Point | null;
  readonly distanceM: number | null;
  readonly coveragePercent: number | null;
}

export interface PlayerObservation extends Frame {
  readonly frameId: string;
  readonly width: number;
  readonly height: number;
  readonly players: readonly ReplayPlayer[];
}

export interface PlayerLabels {
  readonly schemaVersion: 1;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly matchMaxPx: number;
  readonly frames: readonly LabelFrame[];
  readonly route?: { readonly id: string; readonly distanceM: number };
}

function distinctNames(names: readonly string[]) {
  return names.every((name) => typeof name === 'string' && name.trim()) && new Set(names).size === names.length;
}

function validLabels(labels: PlayerLabels) {
  if (!labels || labels.schemaVersion !== 1 || typeof labels.sourceSha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(labels.sourceSha256)
    || ![labels.width, labels.height].every((extent) => Number.isSafeInteger(extent) && extent > 0)
    || !Number.isFinite(labels.matchMaxPx) || labels.matchMaxPx <= 0
    || !Array.isArray(labels.frames) || !labels.frames.length) return false;
  return labels.frames.every((frame: LabelFrame, i) => frame && Number.isSafeInteger(frame.frameNumber) && frame.frameNumber > 0
    && Number.isSafeInteger(frame.timeUs) && frame.timeUs >= 0
    && (i === 0 || (frame.frameNumber > labels.frames[i - 1].frameNumber && frame.timeUs > labels.frames[i - 1].timeUs))
    && Array.isArray(frame.players) && distinctNames(frame.players.map((player: PlayerLabel) => player?.id))
    && frame.players.every(({ image, court }: PlayerLabel) => image && finitePoint(image)
      && image.x >= 0 && image.x < labels.width && image.y >= 0 && image.y < labels.height
      && (court === undefined || (court && finitePoint(court)))))
    && (labels.route === undefined || (labels.route && Number.isFinite(labels.route.distanceM) && labels.route.distanceM > 0
      && labels.frames.some(({ players }: LabelFrame) => players.some(({ id }) => id === labels.route?.id))));
}

function validateObservation(labels: PlayerLabels, observation: PlayerObservation) {
  if (!observation || typeof observation.frameId !== 'string' || !observation.frameId.startsWith(`${labels.sourceSha256}:`)) {
    throw new Error('The player labels and replay observations identify different recordings.');
  }
  if (observation.width !== labels.width || observation.height !== labels.height) {
    throw new Error('The player labels and replay observations use different image sizes.');
  }
  if (!Array.isArray(observation.players) || !distinctNames(observation.players.map((player) => player?.track))
    || observation.players.some(({ image, court, distanceM, coveragePercent }) =>
      (image !== null && (!image || !finitePoint(image))) || (court !== null && (!court || !finitePoint(court)))
      || (distanceM !== null && (!Number.isFinite(distanceM) || distanceM < 0))
      || (coveragePercent !== null && (!Number.isFinite(coveragePercent) || coveragePercent < 0 || coveragePercent > 100)))) {
    throw new Error('The replay observation contains invalid player positions, distances or coverage.');
  }
}

interface Match {
  readonly id: string;
  readonly track: string;
  readonly errorPx: number;
  readonly errorM: number | null;
}

function matchFrame(references: readonly PlayerLabel[], players: readonly ReplayPlayer[], maxPx: number) {
  let best: readonly Match[] = [];
  let bestCost = Infinity;
  const nearby = references.map((reference) => players.flatMap((player) => {
    if (!player.image) return [];
    const errorPx = distance(reference.image, player.image);
    if (errorPx > maxPx) return [];
    const errorM = reference.court && player.court ? distance(reference.court, player.court) : null;
    return [{ id: reference.id, track: player.track, errorPx, errorM }];
  }));

  function search(index: number, matches: readonly Match[], usedTracks: ReadonlySet<string>, cost: number) {
    if (index === nearby.length) {
      if (matches.length > best.length || (matches.length === best.length && cost < bestCost)) {
        best = matches;
        bestCost = cost;
      }
      return;
    }
    for (const match of nearby[index]) {
      if (!usedTracks.has(match.track)) {
        search(index + 1, [...matches, match], new Set([...usedTracks, match.track]), cost + match.errorPx);
      }
    }
    search(index + 1, matches, usedTracks, cost);
  }

  search(0, [], new Set(), 0);
  return best;
}

export function scorePlayerMovement(labels: PlayerLabels, observations: readonly PlayerObservation[], finalFrame: number) {
  if (!validLabels(labels)) throw new Error('Provide valid player labels with linked frames in presentation order.');
  if (!Array.isArray(observations) || !Number.isSafeInteger(finalFrame) || finalFrame < 1) {
    throw new Error('Use replay player observations and the clip frame count.');
  }
  const byFrame = new Map<number, PlayerObservation>();
  for (const observation of observations) {
    validateObservation(labels, observation);
    if (!Number.isSafeInteger(observation.frameNumber) || observation.frameNumber < 1 || observation.frameNumber > finalFrame
      || !Number.isSafeInteger(observation.timeUs) || observation.timeUs < 0 || byFrame.has(observation.frameNumber)) {
      throw new Error('Replay player observations must identify distinct presentation frames within the clip.');
    }
    byFrame.set(observation.frameNumber, observation);
  }

  const latestTrack = new Map<string, string>();
  const trackChanges: { id: string; frameNumber: number; from: string; to: string }[] = [];
  const frames = labels.frames.map(({ frameNumber, timeUs, players }) => {
    const observed = byFrame.get(frameNumber);
    if (!observed || observed.timeUs !== timeUs) {
      throw new Error(`Missing or mismatched replay observation for presentation frame ${frameNumber}.`);
    }
    const matches = matchFrame(players, observed.players, labels.matchMaxPx);
    for (const { id, track } of matches) {
      const previous = latestTrack.get(id);
      if (previous && previous !== track) trackChanges.push({ id, frameNumber, from: previous, to: track });
      latestTrack.set(id, track);
    }
    return { frameNumber, timeUs, frameId: observed.frameId, eligible: players.length, matches,
      unmatchedReferenceIds: players.filter(({ id }) => !matches.some((match) => match.id === id)).map(({ id }) => id),
      unassignedReplayTracks: observed.players.filter(({ track, image }) =>
        image && !matches.some((match) => match.track === track)).map(({ track }) => track) };
  });

  const allMatches = frames.flatMap(({ matches }) => matches);
  const eligible = frames.reduce((total, frame) => total + frame.eligible, 0);
  const errorM = allMatches.flatMap((match) => match.errorM === null ? [] : [match.errorM]);
  const route = labels.route;
  const routeTrack = route && latestTrack.get(route.id);
  const routeChanged = route && trackChanges.some(({ id }) => id === route.id);
  const lastPlayer = routeTrack && !routeChanged ? byFrame.get(finalFrame)?.players.find(({ track }) => track === routeTrack) : null;
  const routeResult = route ? {
    measuredM: route.distanceM, track: routeChanged ? null : routeTrack ?? null,
    reportedM: lastPlayer?.distanceM ?? null, reportedCoveragePercent: lastPlayer?.coveragePercent ?? null,
    signedDifferenceM: lastPlayer?.distanceM == null ? null : lastPlayer.distanceM - route.distanceM,
    outcome: routeChanged ? 'track-changed' : lastPlayer?.distanceM == null || lastPlayer.coveragePercent === null ? 'unavailable'
      : lastPlayer.coveragePercent < 100 || frames.some(({ unmatchedReferenceIds }) => unmatchedReferenceIds.includes(route.id))
        ? 'partial-coverage' : 'reported',
  } : null;
  return { frames, eligible, matched: allMatches.length, sampledCoverage: eligible ? allMatches.length / eligible : null,
    matchMaxPx: labels.matchMaxPx,
    pixels: { count: allMatches.length, ...distribution(allMatches.map(({ errorPx }) => errorPx)) },
    metres: { count: errorM.length, ...distribution(errorM) }, trackChanges, route: routeResult };
}
