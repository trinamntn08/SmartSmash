import type { ShuttleObservation } from './stroke-benchmark';

type Side = 'left' | 'right';

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Arm {
  readonly shoulder: Point;
  readonly elbow: Point;
  readonly wrist: Point;
  readonly confidence: number;
}

interface Person {
  readonly center: Point;
  readonly height: number;
  readonly arms: Partial<Record<Side, Arm>>;
}

type Shuttle = Point & { readonly confidence: number };

interface EvidenceFrame {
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

const sides = ['left', 'right'] as const;
const distance = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y);
const maximumPoseGapUs = 90_000;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function probability(value: unknown): value is number {
  return finite(value) && value >= 0 && value <= 1;
}

function readPoint(value: unknown, width: number, height: number): Point {
  if (!record(value) || !finite(value.x) || !finite(value.y)
    || value.x < 0 || value.x > width || value.y < 0 || value.y > height) {
    throw new Error('YOLO observations need coordinates inside the source frame.');
  }
  return { x: value.x, y: value.y };
}

function readPlayers(value: unknown, width: number, height: number): Person[] {
  if (!Array.isArray(value)) throw new Error('Include a players array for every evaluated pose frame.');
  return value.map((player) => {
    if (!record(player) || !finite(player.height) || player.height <= 0 || player.height > height || !record(player.arms)) {
      throw new Error('Each pose needs a person height, center and arm landmarks.');
    }
    const arms: Partial<Record<Side, Arm>> = {};
    for (const side of sides) {
      const arm = player.arms[side];
      if (arm === undefined) continue;
      if (!record(arm) || !probability(arm.confidence)) throw new Error('Arm confidence must be a probability.');
      arms[side] = {
        shoulder: readPoint(arm.shoulder, width, height), elbow: readPoint(arm.elbow, width, height),
        wrist: readPoint(arm.wrist, width, height), confidence: arm.confidence,
      };
    }
    return { center: readPoint(player.center, width, height), height: player.height, arms };
  });
}

function readShuttles(value: unknown, width: number, height: number): Shuttle[] {
  if (!Array.isArray(value)) throw new Error('Include a shuttles array for every evaluated detection frame.');
  return value.map((shuttle) => {
    if (!record(shuttle) || !probability(shuttle.confidence)) throw new Error('Shuttle confidence must be a probability.');
    return { ...readPoint(shuttle, width, height), confidence: shuttle.confidence };
  });
}

function checkModel(value: unknown) {
  if (!record(value) || typeof value.name !== 'string' || typeof value.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.sha256)) throw new Error('Each YOLO model needs a filename and SHA-256.');
  return { name: value.name, sha256: value.sha256, classId: value.classId, label: value.label };
}

export function readYoloObservations(
  value: unknown, sourceSha256: string, width: number, height: number, timesUs: readonly number[],
) {
  if (!record(value) || value.schemaVersion !== 1 || value.sourceSha256 !== sourceSha256) {
    throw new Error('YOLO observations do not match the recording SHA-256 or schema.');
  }
  if (value.width !== width || value.height !== height || !record(value.models) || !Array.isArray(value.frames) || !value.frames.length) {
    throw new Error('YOLO observations need matching source dimensions, model metadata and decoded frames.');
  }
  const models = {
    pose: value.models.pose === undefined ? undefined : checkModel(value.models.pose),
    shuttle: value.models.shuttle === undefined ? undefined : checkModel(value.models.shuttle),
  };
  if (!models.pose && !models.shuttle) throw new Error('The observations need at least one YOLO model.');
  let previous = -1;
  const frames = value.frames.map((frame) => {
    if (!record(frame) || !finite(frame.frame) || !Number.isSafeInteger(frame.frame) || frame.frame <= previous
      || frame.frame >= timesUs.length || (previous >= 0 && frame.frame !== previous + 1)) {
      throw new Error('YOLO observations need a contiguous range of decoded frame ordinals.');
    }
    previous = frame.frame;
    return {
      timeUs: timesUs[frame.frame],
      players: models.pose ? readPlayers(frame.players, width, height) : [],
      shuttles: models.shuttle ? readShuttles(frame.shuttles, width, height) : [],
    };
  });
  return { width, models, frames, durationMs: value.durationMs, inferenceMs: value.inferenceMs,
    runtime: value.runtime, crop: value.crop, imageSize: value.imageSize, device: value.device, batchSize: value.batchSize };
}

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
