import { projectPoint, type Matrix3, type Point } from '../../geometry/projective';
import type { PlayObservation } from './active-play';
import { returnContact } from './contact-evidence';
import { doublesCourt } from '../court/court-geometry';
import type { ContactEvent } from './replay-measurements';

export interface ShuttlePlayer {
  readonly feet: Point;
  readonly height: number;
  readonly stable: boolean;
  readonly servicePosition: boolean;
  readonly nearSide: boolean;
  readonly width: number;
}

interface ShuttleFrame {
  readonly timeUs: number;
  readonly frameId: string;
  readonly offset: Point;
  trace?: PlayObservation['trace'];
  readonly visible: boolean;
  readonly players: readonly ShuttlePlayer[];
  readonly quietUs: number;
  readonly action: boolean;
  readonly movingPlayers: readonly ShuttlePlayer[];
  flight?: true;
  serve?: readonly string[];
  serverSide?: ContactEvent['side'];
  contact?: ContactEvent;
  dead?: readonly string[];
}

interface FlightPoint extends Point {
  readonly brightness: number;
  readonly frame: ShuttleFrame;
  readonly error: number;
}

interface ShuttlePoint extends FlightPoint {
  readonly path: readonly FlightPoint[];
  readonly length: number;

}

const lookaheadUs = 520_000;
const maxLinkUs = 112_000;
const servePreparationUs = 600_000;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function overlapsPlayer(point: Point, player: ShuttlePlayer) {
  return Math.abs(point.x - player.feet.x) <= player.width * 0.64
    && point.y >= player.feet.y - 1.05 * player.height && point.y <= player.feet.y + 0.10 * player.height;
}

function playersInMotion(image: Uint8Array, previous: Uint8Array, width: number, players: readonly ShuttlePlayer[]) {
  const height = image.length / width;
  const moving: ShuttlePlayer[] = [];
  for (const player of players) {
    const radius = Math.max(6, player.width * 0.8);
    const left = Math.max(0, Math.floor(player.feet.x - radius));
    const right = Math.min(width, Math.ceil(player.feet.x + radius));
    const top = Math.max(0, Math.floor(player.feet.y - player.height * 1.1));
    const bottom = Math.min(height, Math.ceil(player.feet.y - player.height * 0.45));
    let changed = 0;
    let count = 0;
    for (let y = top; y < bottom; y += 3) {
      for (let x = left; x < right; x += 3) {
        const index = y * width + x;
        if (Math.abs(image[index] - previous[index]) >= 23) changed++;
        count++;
      }
    }
    if (count && changed / count > 0.19) moving.push(player);
  }
  return moving;
}

function reach(point: Point, player: ShuttlePlayer, from: number, to: number) {
  return Math.abs(point.x - player.feet.x) <= 0.72 * player.height
    && point.y >= player.feet.y - from * player.height && point.y <= player.feet.y - to * player.height;
}

/** Bright moving components against nearby pixels and the preceding aligned image. */
function movingSpots(
  image: Uint8Array, previous: Uint8Array, width: number, left: Int16Array, right: Int16Array, mask: Uint8Array,
  maxCandidates: number,
) {
  mask.fill(0);
  const spots: { x: number; y: number; brightness: number }[] = [];
  for (let y = 3; y < left.length - 3; y++) {
    const offset = y * width;
    for (let x = left[y]; x < right[y]; x++) {
      const i = offset + x;
      const value = image[i];
      if (value >= 106 && value - previous[i] >= 20) mask[i] = 1;
    }
  }
  const neighbors = [-1, 1, -width, width];
  const queue: number[] = [];
  const ringOffsets = [-3, 3, -3 * width, 3 * width, 5, -5, 5 * width, -5 * width];
  const motionOffsets = [8, -8, 8 * width, -8 * width, 6 * width + 6, 6 * width - 6, -6 * width + 6, -6 * width - 6];
  for (let y = 3; y < left.length - 3; y++) {
    const offset = y * width;
    for (let x = left[y]; x < right[y]; x++) {
      const seed = offset + x;
      if (!mask[seed]) continue;
      queue.length = 0;
      queue.push(seed);
      mask[seed] = 0;
      let topValue = 0;
      let sumX = 0;
      let sumY = 0;
      for (let j = 0; j < queue.length; j++) {
        const pixel = queue[j];
        if (j < 60) {
          topValue = Math.max(topValue, image[pixel]);
          sumX += pixel % width;
          sumY += Math.floor(pixel / width);
        }
        for (const displacement of neighbors) {
          const next = pixel + displacement;
          if (mask[next]) {
            mask[next] = 0;
            queue.push(next);
          }
        }
      }
      if (queue.length > 42) continue;
      const cx = sumX / queue.length;
      const cy = sumY / queue.length;
      const center = Math.round(cx) + Math.round(cy) * width;
      const ring = ringOffsets.map((delta) => image[center + delta]);
      if (ring.some((value) => value === undefined)) continue;
      const contrast = topValue - ring.reduce((sum, value) => sum + value, 0) / ring.length;
      if (contrast < 14 || motionOffsets.filter((delta) =>
        Math.abs(image[center + delta] - previous[center + delta]) > 17).length > 2) continue;
      const brightness = topValue - ((previous[seed] + previous[center]) / 2);
      if (spots.length === maxCandidates && brightness <= spots[maxCandidates - 1].brightness) continue;
      const position = spots.findIndex((spot) => spot.brightness < brightness);
      const spot = { x: cx, y: cy, brightness };
      if (position === -1) spots.push(spot);
      else spots.splice(position, 0, spot);
      if (spots.length > maxCandidates) spots.pop();
    }
  }
  return spots;
}

export const maxMovingShuttleCandidates = 34;

export function createMovingShuttleDetector(
  width: number, height: number, corners: readonly Point[], maxCandidates = maxMovingShuttleCandidates,
) {
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > maxMovingShuttleCandidates) {
    throw new RangeError(`Shuttle detection needs between 1 and ${maxMovingShuttleCandidates} candidates per frame.`);
  }
  const left = new Int16Array(height);
  const right = new Int16Array(height);
  const top = Math.min(corners[2].y, corners[3].y);
  const bottom = Math.max(corners[0].y, corners[1].y);
  for (let y = 3; y < height - 3; y++) {
    if (y < top - height * 0.31 || y > bottom + height * 0.05) continue;
    const fraction = Math.max(0, Math.min(1, (y - top) / Math.max(1, bottom - top)));
    const x0 = corners[3].x + fraction * (corners[0].x - corners[3].x);
    const x1 = corners[2].x + fraction * (corners[1].x - corners[2].x);
    const margin = Math.max(12, width * (y < top ? 0.065 : 0.035));
    left[y] = Math.max(5, Math.floor(Math.min(x0, x1) - margin));
    right[y] = Math.min(width - 5, Math.ceil(Math.max(x0, x1) + margin));
  }

  const mask = new Uint8Array(width * height);
  return (current: Uint8Array, previous: Uint8Array) =>
    movingSpots(current, previous, width, left, right, mask, maxCandidates);
}

const trajectory = (point: ShuttlePoint): readonly FlightPoint[] => [...point.path, point];

interface Landing {
  readonly point: FlightPoint;
  matches: number;
}

export function createShuttleEvidence(
  width: number, height: number, corners: readonly Point[], toCourt: Matrix3,
  audioNear: (timeUs: number) => boolean, receive: (observation: PlayObservation) => void,
  source = { width, height },
) {
  const detect = createMovingShuttleDetector(width, height, corners);
  let previousImage: Uint8Array | null = null;
  let previousPoints: readonly ShuttlePoint[] = [];
  let lastFlight: ShuttlePoint | undefined;
  let lastVisibleUs = -Infinity;
  let lastDeadUs = -Infinity;
  let pending: ShuttleFrame[] = [];
  let landings: Landing[] = [];
  let serveCandidate: { point: FlightPoint; player: ShuttlePlayer } | undefined;
  let pendingEnd: FlightPoint | undefined;
  let lastFlushedUs: number | null = null;

  function flush(throughUs: number) {
    let count = 0;
    for (const frame of pending) {
      if (frame.timeUs > throughUs) break;
      if (pendingEnd?.frame === frame) {
        frame.dead = ['Descending shuttle trajectory near the court floor', 'Shuttle-sized spot remains at the landing point'];
        lastDeadUs = frame.timeUs;
        pendingEnd = undefined;
      }
      const audio = (frame.serve || frame.dead) && audioNear(frame.timeUs);
      let contact = frame.dead ? undefined : frame.contact;
      if (frame.serve && lastFlushedUs !== null && frame.timeUs - lastFlushedUs <= maxLinkUs) {
        contact = {
          timeUs: frame.timeUs, earliestUs: lastFlushedUs, latestUs: frame.timeUs, frameId: frame.frameId,
          kind: 'serve', side: frame.serverSide ?? null, confidence: audio ? 'high' : 'medium',
          evidence: audio ? [...frame.serve, 'Nearby audio transient'] : frame.serve,
        };
      }
      receive({
        timeUs: frame.timeUs,
        frameId: frame.frameId,
        visibility: frame.visible || frame.flight ? 'reviewable' : 'unresolved',
        shuttle: frame.flight,
        trace: frame.trace,
        possiblePlay: frame.action || undefined,
        serve: frame.serve,
        dead: frame.dead,
        audio: audio ? true : undefined,
        contact,
      });
      lastFlushedUs = frame.timeUs;
      count++;
    }
    if (count) pending = pending.slice(count);
  }

  function cut(timeUs: number, frameId: string, aligned: boolean) {
    flush(Infinity);
    receive({ timeUs, frameId, visibility: aligned ? 'cut' : 'unresolved' });
    previousImage = null;
    previousPoints = [];
    lastFlight = undefined;
    lastVisibleUs = -Infinity;
    lastDeadUs = -Infinity;
    landings = [];
    serveCandidate = undefined;
    pendingEnd = undefined;
    lastFlushedUs = null;
  }

  function associate(point: Point, timeUs: number) {
    let previous: ShuttlePoint | undefined;
    let best = Infinity;
    let error = 10;
    for (const candidate of previousPoints) {
      const delta = (timeUs - candidate.frame.timeUs) / 33_333;
      const moved = distance(point, candidate);
      if (delta <= 0 || delta > maxLinkUs / 33_333 || moved < 1.15 || moved > 38 * delta + 3) continue;
      const older = candidate.path.at(-1);
      const period = older ? (candidate.frame.timeUs - older.frame.timeUs) / 33_333 : 0;
      const predicted = older && period > 0 ? {
        x: candidate.x + (candidate.x - older.x) * delta / period,
        y: candidate.y + (candidate.y - older.y) * delta / period,
      } : candidate;
      const miss = distance(point, predicted);
      const contactTurn = candidate.frame.players.some((player) => reach(candidate, player, 1.30, 0.18));
      if (older && miss > (contactTurn ? 30 : 14) * delta + 4) continue;
      const cost = miss / delta + Math.max(0, delta - 1) * 5 - Math.min(7, candidate.length) * 2;
      if (cost < best) {
        error = miss / delta;
        best = cost;
        previous = candidate;
      }
    }
    if (!previous) return { path: [], error, length: 1 };
    const { path, length, ...lastPoint } = previous;
    return { path: [...path.slice(-6), lastPoint], error, length: Math.min(8, 1 + length) };
  }

  function confirm(points: readonly ShuttlePoint[]) {
    let best: ShuttlePoint | undefined;
    let bestScore = -Infinity;
    let competingScore = -Infinity;
    for (const point of points) {
      if (point.length < 4 || point.frame.timeUs - lastDeadUs < 180_000) continue;
      const path = trajectory(point);
      const first = path[0];
      const span = point.frame.timeUs - first.frame.timeUs;
      const displacement = Math.max(...path.map((sample) => distance(sample, first)));
      if (span < 92_000 || displacement < 18) continue;
      const clear = path.slice(1, -1).filter((sample) =>
        !sample.frame.players.some((player) => overlapsPlayer(sample, player)));
      if (clear.length < 2 || clear.length < (path.length - 2) * 0.65) continue;
      const continuity = lastFlight && path.some((sample) => (sample.frame === lastFlight!.frame && distance(sample, lastFlight!) < 9) ||
        (Math.abs(sample.frame.timeUs - lastFlight!.frame.timeUs) <= 65_000 && distance(sample, lastFlight!) < 23));
      const onCourtContact = path.some((sample) =>
        sample.frame.players.some((player) => reach(sample, player, 1.35, 0.12)));
      if (!continuity && !onCourtContact) continue;
      const fit = path.slice(2).reduce((total, sample) => total + sample.error, 0) / (path.length - 2);
      if (fit > 9) continue;
      const score = Math.min(7, point.length) * 2 + (continuity ? 10 : 0) + Math.min(4, displacement / 13) - fit * 0.6;
      if (score > bestScore) {
        if (best && distance(best, point) > 12) competingScore = bestScore;
        bestScore = score;
        best = point;
      } else if (best && distance(best, point) > 12) competingScore = Math.max(competingScore, score);
    }
    if (!best || bestScore - competingScore < 1.2) return;
    const path = trajectory(best);
    for (const [i, point] of path.entries()) {
      if (point.frame.timeUs <= lastDeadUs) continue;
      point.frame.flight = true;
      // Lookahead changes the active alignment. Restore each observation with its own offset.
      const { offset } = point.frame;
      const x = point.x * source.width / width + offset.x;
      const y = point.y * source.height / height + offset.y;
      if (x >= 0 && x < source.width && y >= 0 && y < source.height) {
        point.frame.trace ??= { point: { x, y }, offset, previousFrameId: path[i - 1]?.frame.frameId };
      }
    }
    if (pendingEnd && best.frame.timeUs - pendingEnd.frame.timeUs >= 150_000) {
      pendingEnd = undefined;
    }
    const first = path[0];
    if ((!lastFlight || first.frame.timeUs - lastFlight.frame.timeUs >= servePreparationUs)
      && first.frame.quietUs >= servePreparationUs) {
      const player = first.frame.players.find((candidate) => candidate.stable && candidate.servicePosition
        && reach(first, candidate, 1.08, 0.19));
      if (player) serveCandidate = { point: first, player };
    }
    if (serveCandidate) {
      const { point, player } = serveCandidate;
      if (best.frame.timeUs - point.frame.timeUs > 330_000) serveCandidate = undefined;
      else if (!reach(best, player, 1.25, 0.1) && distance(best, player.feet) > distance(point, player.feet) + 8) {
        point.frame.serve = ['Stable player in a service position', 'Shuttle flight starts and moves away from the upper body'];
        point.frame.serverSide = player.nearSide ? 'near' : 'far';
        serveCandidate = undefined;
      }
    }
    if (lastFlight && best.frame.timeUs <= lastFlight.frame.timeUs) return;
    const observed = path.map(({ x, y, frame }) => ({ x, y, timeUs: frame.timeUs, frameId: frame.frameId }));
    for (let pivot = 2; pivot < path.length - 2; pivot++) {
      const center = path[pivot];
      if (center.frame.timeUs <= lastDeadUs || center.frame.serve || center.frame.dead || center.frame.contact?.confidence === 'high') continue;
      const reachable = center.frame.players.filter((player) => reach(center, player, 1.25, 0.18));
      if (!reachable.length || reachable.some((player) => player.nearSide !== reachable[0].nearSide)) continue;
      const candidate = returnContact(observed, pivot, {
        side: reachable[0].nearSide ? 'near' : 'far',
        playerMotion: reachable.some((player) => center.frame.movingPlayers.includes(player)),
        audio: audioNear(center.frame.timeUs),
      });
      if (candidate && (!center.frame.contact || candidate.confidence === 'high')) center.frame.contact = candidate;
    }
    lastFlight = best;
    const floor = projectPoint(toCourt, best);
    const approach = path.at(-3);
    if (floor && approach && best.y - approach.y >= 7
      && floor.x >= -0.75 && floor.x <= doublesCourt.widthM + 0.75
      && floor.y >= -0.75 && floor.y <= doublesCourt.lengthM + 0.75
      && !best.frame.players.some((player) => overlapsPlayer(best, player))) {
      landings.push({ point: best, matches: 0 });
    }
  }

  function observeLandings(image: Uint8Array, timeUs: number) {
    landings = landings.filter((landing) => {
      const { point } = landing;
      const elapsed = timeUs - point.frame.timeUs;
      if (elapsed < 20_000) return true;
      if (elapsed > 330_000 || point.frame.timeUs <= lastDeadUs ||
        (lastFlight && lastFlight.frame.timeUs > point.frame.timeUs && distance(lastFlight, point) > 5)) return false;
      const center = Math.round(point.x) + Math.round(point.y) * width;
      const bright = Math.max(image[center], image[center - 1], image[center + 1], image[center - width], image[center + width]);
      const surround = (image[center - 4] + image[center + 4] + image[center - 4 * width] + image[center + 4 * width]) / 4;
      if (bright < 106 || bright - surround < 13) return false;
      landing.matches++;
      if (elapsed < 160_000 || landing.matches < 4) return true;
      pendingEnd ??= point;
      return false;
    });
  }

  function observe(timeUs: number, frameId: string, current: Uint8Array, players: readonly ShuttlePlayer[], offset = { x: 0, y: 0 }) {
    const visible = players.length > 0;
    if (visible && lastVisibleUs === -Infinity) lastVisibleUs = timeUs;
    if (!visible) lastVisibleUs = -Infinity;
    const movingPlayers = previousImage ? playersInMotion(current, previousImage, width, players) : [];
    const frame: ShuttleFrame = {
      timeUs, frameId, visible, players, movingPlayers, offset,
      action: movingPlayers.some((player) => player.nearSide) && movingPlayers.some((player) => !player.nearSide),
      quietUs: timeUs - Math.max(lastFlight?.frame.timeUs ?? -Infinity, lastVisibleUs),
    };
    pending.push(frame);
    if (previousImage) {
      const spots = detect(current, previousImage);
      const points = spots.map((spot) => ({ ...spot, ...associate(spot, timeUs), frame }));
      confirm(points);
      observeLandings(current, timeUs);
      const history = previousPoints.filter(({ frame: last }) => timeUs - last.timeUs < maxLinkUs);
      previousPoints = [...points, ...history];
    }
    previousImage = current;
    flush(timeUs - lookaheadUs);
  }

  return { observe, cut, finish: () => flush(Infinity) };
}
