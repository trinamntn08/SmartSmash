import { sides, type Side, type Point, type Arm, type Person, type Shuttle } from '../src/analysis/rally/yolo-contact-variants.ts';
export { yoloContactVariants } from '../src/analysis/rally/yolo-contact-variants.ts';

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
