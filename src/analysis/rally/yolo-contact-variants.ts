import type { ShuttleObservation } from './direction-change';

export type Side = 'left' | 'right';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Arm {
  readonly shoulder: Point;
  readonly elbow: Point;
  readonly wrist: Point;
  readonly confidence: number;
}

export interface Person {
  readonly center: Point;
  readonly height: number;
  readonly arms: Partial<Record<Side, Arm>>;
}

export type Shuttle = Point & { readonly confidence: number };

export interface EvidenceFrame {
  readonly timeUs: number;
  readonly players: readonly Person[];
  readonly shuttles: readonly Shuttle[];
}

interface YoloObservations {
  readonly width: number;
  readonly models: { readonly pose?: unknown; readonly shuttle?: unknown };
  readonly frames: readonly EvidenceFrame[];
}

interface PoseCue extends Point {
  readonly timeUs: number;
  readonly height: number;
  readonly player: Point;
  readonly score: number;
}

interface FlightCue extends Point {
  readonly timeUs: number;
  readonly score: number;
}

type DirectionChange = (timesUs: readonly number[], observations: readonly ShuttleObservation[]) => number[];

export const sides = ['left', 'right'] as const;
const distance = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y);
const maximumPoseGapUs = 90_000;

function matchPerson(person: Person, people: readonly Person[]) {
  const nearby = people.flatMap((other) => {
    const shift = distance(person.center, other.center) / person.height;
    const scale = other.height / person.height;
    return scale >= 0.68 && scale <= 1.47 && shift < 0.34 ? [{ other, shift }] : [];
  }).sort((a, b) => a.shift - b.shift);
  return nearby.length > 1 && nearby[1].shift - nearby[0].shift < 0.09 ? undefined : nearby[0]?.other;
}

function poseMotion(frames: readonly EvidenceFrame[]): PoseCue[] {
  const cues: PoseCue[] = [];
  for (let i = 1; i + 1 < frames.length; i++) {
    const [prior, current, next] = frames.slice(i - 1, i + 2);
    if (current.timeUs - prior.timeUs > maximumPoseGapUs || next.timeUs - current.timeUs > maximumPoseGapUs) continue;
    const seconds = (next.timeUs - prior.timeUs) / 1_000_000;
    for (const person of current.players) {
      const before = matchPerson(person, prior.players);
      const after = matchPerson(person, next.players);
      for (const side of sides) {
        const a = before?.arms[side];
        const b = person.arms[side];
        const c = after?.arms[side];
        if (!a || !b || !c) continue;
        const relative = (arm: Arm, joint: 'wrist' | 'elbow') => ({
          x: arm[joint].x - arm.shoulder.x, y: arm[joint].y - arm.shoulder.y,
        });
        const wristMotion = distance(relative(a, 'wrist'), relative(c, 'wrist'));
        const elbowMotion = distance(relative(a, 'elbow'), relative(c, 'elbow'));
        const rate = (0.8 * wristMotion + 0.2 * elbowMotion) / (person.height * seconds);
        const score = rate * Math.min(a.confidence, b.confidence, c.confidence);
        if (score >= 0.42) cues.push({ ...b.wrist, timeUs: current.timeUs, height: person.height, player: person.center, score });
      }
    }
  }
  return cues;
}

function chooseTrace(frames: readonly EvidenceFrame[], width: number): ShuttleObservation[] {
  const observations: ShuttleObservation[] = [];
  for (const { timeUs, shuttles } of frames) {
    const last = observations.at(-1);
    const elapsedUs = last ? timeUs - last.timeUs : Infinity;
    const recent = last && elapsedUs <= 115_000 ? last : undefined;
    const radius = width * (0.012 + 2.2 * elapsedUs / 1_000_000);
    let best: Shuttle | undefined;
    let cost = -Infinity;
    for (const shuttle of shuttles) {
      if (shuttle.confidence < 0.24) continue;
      const deviation = recent ? distance(recent, shuttle) / radius : 0;
      const score = shuttle.confidence - Math.min(1.0, 0.55 * deviation);
      if (score > cost) {
        best = shuttle;
        cost = score;
      }
    }
    if (best && cost >= 0.16) observations.push({ ...best, timeUs });
  }
  return observations;
}

function flightCues(
  track: readonly ShuttleObservation[], timesUs: readonly number[], width: number, directionChange: DirectionChange,
): FlightCue[] {
  const progress = track.filter(({ confidence }) => confidence >= 0.30);
  const changeTimes = directionChange(timesUs, track.map((point) => ({ ...point, x: point.x * 1280 / width, y: point.y * 1280 / width })));
  const turns = changeTimes.flatMap((timeUs) => {
    const point = progress.find((entry) => entry.timeUs >= timeUs);
    return point && point.timeUs - timeUs <= 60_000 ? [{ ...point, timeUs, score: point.confidence + 0.5 }] : [];
  });
  const departures: FlightCue[] = [];
  for (let i = 0; i + 2 < progress.length; i++) {
    const previous = progress[i - 1];
    const older = progress[i - 2];
    const [first, middle, last] = progress.slice(i, i + 3);
    const pause = !previous || first.timeUs - previous.timeUs > 130_000;
    const stationary = older && first.timeUs - older.timeUs <= 160_000 &&
      distance(first, older) <= width * 0.004 && distance(first, previous) <= width * 0.004;
    if (!pause && !stationary) continue;
    if (middle.timeUs - first.timeUs > 90_000 || last.timeUs - middle.timeUs > 90_000) continue;
    const travelled = distance(first, middle) + distance(middle, last);
    if (travelled < width * 0.009 || distance(first, last) < 0.85 * travelled) continue;
    departures.push({ ...first, score: Math.min(first.confidence, middle.confidence, last.confidence) });
  }
  return [...turns, ...departures];
}

function selectEvents<T extends { readonly timeUs: number; readonly score: number }>(
  cues: readonly T[], overlaps: (a: T, b: T) => boolean,
) {
  const selected: T[] = [];
  for (const cue of [...cues].sort((a, b) => b.score - a.score)) {
    if (!selected.some((prior) => overlaps(prior, cue))) selected.push(cue);
  }
  return [...new Set(selected.map(({ timeUs }) => timeUs))].sort((a, b) => a - b);
}

function flightEvents(cues: readonly FlightCue[]) {
  return selectEvents(cues, (a, b) => Math.abs(a.timeUs - b.timeUs) <= 66_667);
}

function fusedEvents(flights: readonly FlightCue[], motion: readonly PoseCue[]) {
  const supported = flights.flatMap((flight) => {
    const nearby = motion.filter((pose) => Math.abs(flight.timeUs - pose.timeUs) <= 95_000
      && distance(flight, pose) <= 0.64 * pose.height);
    if (!nearby.length) return [];
    const strongest = Math.max(...nearby.map((pose) => pose.score - distance(flight, pose) / pose.height));
    return strongest >= 0.32 ? [{ ...flight, score: flight.score + strongest }] : [];
  });
  return flightEvents(supported);
}

export function yoloContactVariants(
  evidence: YoloObservations, directionChange: DirectionChange, trajectory?: readonly ShuttleObservation[],
) {
  const timesUs = evidence.frames.map(({ timeUs }) => timeUs);
  const motion = evidence.models.pose ? poseMotion(evidence.frames) : undefined;
  const shuttle = evidence.models.shuttle
    ? flightCues(chooseTrace(evidence.frames, evidence.width), timesUs, evidence.width, directionChange) : undefined;
  const trajectoryFlight = trajectory && motion ? flightCues(trajectory.filter(({ timeUs }) =>
    timeUs >= timesUs[0] && timeUs <= timesUs[timesUs.length - 1]), timesUs, evidence.width, directionChange) : undefined;
  return {
    ...(motion && { 'yolo-pose': selectEvents(motion.filter(({ score }) => score >= 1.22),
      (a, b) => Math.abs(a.timeUs - b.timeUs) <= 100_000 && distance(a.player, b.player) < 0.4 * a.height) }),
    ...(shuttle && { 'yolo-shuttle': flightEvents(shuttle) }),
    ...(shuttle && motion && { 'yolo-pose-shuttle': fusedEvents(shuttle, motion) }),
    ...(trajectoryFlight && motion && { 'trajectory-yolo-pose': fusedEvents(trajectoryFlight, motion) }),
  };
}
