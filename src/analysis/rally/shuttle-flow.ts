import { distance, type Point } from '../../geometry/projective';
import type { IndexedFrame } from '../../measurement/contracts';
import type { PresentationReviewMedia } from '../../media/contracts';
import { MediaError } from '../../media/media-error';
import type { AvcFrameSelection } from '../../media/scan-avc';
import type { DetectedCourt, FlowProgress, ShuttleCandidateSample, ShuttleTrackSample } from '../badminton';

export interface ShuttleFlowRequest {
  readonly recording: File;
  readonly framingId: string;
  readonly playbackOffsetUs: number;
  readonly frameCount: number;
  readonly court: DetectedCourt;
  readonly frames: readonly AvcFrameSelection[];
  readonly maxCandidates: number;
  readonly nativePixels?: boolean;
}

export type ShuttleFlowReply =
  | { readonly kind: 'progress'; readonly done: number }
  | { readonly kind: 'complete'; readonly samples: readonly ShuttleCandidateSample[] }
  | { readonly kind: 'failed'; readonly message: string; readonly mediaIssue?: MediaError['issue'] };

export async function detectShuttleCandidates(
  media: PresentationReviewMedia, court: DetectedCourt, frames: readonly IndexedFrame[], maxCandidates: number,
  signal: AbortSignal, onProgress: FlowProgress, nativePixels = false,
): Promise<readonly ShuttleCandidateSample[]> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./shuttle-flow.worker.ts', import.meta.url), { type: 'module' });
  let abort: (() => void) | undefined;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<ShuttleFlowReply>) => {
        if (data.kind === 'progress') onProgress(data.done, frames.length);
        else if (data.kind === 'complete') resolve(data.samples);
        else {
          const issue = data.mediaIssue;
          reject(issue?.stage === 'decoder' || issue?.stage === 'timing'
            ? new MediaError(issue.stage, issue.code, issue.message) : new Error(data.message));
        }
      };
      worker.onerror = () => reject(new Error('Shuttle detection could not finish.'));
      worker.onmessageerror = () => reject(new Error('The browser could not read shuttle detection evidence.'));
      worker.postMessage({
        recording: media.recording, framingId: media.framingId, playbackOffsetUs: media.playbackOffsetUs,
        frameCount: media.index.frames.length, court, maxCandidates, nativePixels,
        frames: frames.map(({ id, ordinal, presentationUs }) => ({ id, ordinal, presentationUs })),
      } satisfies ShuttleFlowRequest);
    });
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}

const maxLinkUs = 112_000;
const nominalFrameUs = 33_333;
const ambiguityCostPx = 3;
const ambiguityDistancePx = 4;
const confirmationPoints = 4;
const confirmationUs = 64_000;
// Cap even malformed high-cadence streams while retaining 64 ms of history up to 480 fps.
const seedLimit = 36;

interface Observation {
  readonly index: number;
  readonly timeUs: number;
  readonly point: Point;
  readonly fitted: Point;
  readonly strength: number;
}

interface SeedPath {
  readonly tail: Observation;
  readonly points: readonly Observation[];
  readonly error: number;
}

interface Choice<T> {
  readonly value: T;
  readonly where: Point;
  readonly cost: number;
}

function uniqueBest<T>(choices: readonly Choice<T>[]): T | undefined {
  const best = choices.reduce<Choice<T> | undefined>((known, choice) =>
    !known || choice.cost < known.cost ? choice : known, undefined);
  if (!best || choices.some((choice) => choice.cost - best.cost < ambiguityCostPx
    && distance(choice.where, best.where) > ambiguityDistancePx)) return undefined;
  return best.value;
}

function linkCost(next: Observation, last: Observation, before?: Observation): number | null {
  const elapsedUs = next.timeUs - last.timeUs;
  if (elapsedUs <= 0 || elapsedUs > maxLinkUs) return null;
  const elapsed = elapsedUs / nominalFrameUs;
  const moved = distance(next.fitted, last.fitted);
  if (moved < 1.25 * Math.min(elapsed, 1) || moved > 75 * elapsed + 3) return null;
  if (!before) return moved / elapsed;
  const scale = elapsedUs / (last.timeUs - before.timeUs);
  const expected = {
    x: last.fitted.x + (last.fitted.x - before.fitted.x) * scale,
    y: last.fitted.y + (last.fitted.y - before.fitted.y) * scale,
  };
  const error = distance(next.fitted, expected);
  return error > 30 * elapsed + 4 ? null : error / elapsed;
}

/** Associate observed candidates in fitted coordinates and publish their original source points. */
export function trackShuttleCandidates(input: readonly ShuttleCandidateSample[], width = 960): readonly ShuttleTrackSample[] {
  const scale = 960 / width;
  const output: ShuttleTrackSample[] = input.map(({ frameId, timeUs, offset, cutBefore }) =>
    ({ frameId, timeUs, offset, cutBefore, point: null, segment: null }));
  let seeds: readonly SeedPath[] = [];
  let track: { before?: Observation; last: Observation } | undefined;
  let segment = 0;

  function mark(observation: Observation) {
    output[observation.index] = { ...output[observation.index], point: observation.point, segment };
  }

  for (const [index, frame] of input.entries()) {
    const { offset, timeUs } = frame;
    if (frame.cutBefore || !offset || index > 0 && timeUs <= input[index - 1].timeUs) {
      seeds = [];
      track = undefined;
      continue;
    }
    const observations: Observation[] = frame.candidates.map(({ point, strength }) => ({
      index, timeUs, point, strength, fitted: { x: (point.x - offset.x) * scale, y: (point.y - offset.y) * scale },
    }));
    if (track && timeUs - track.last.timeUs <= maxLinkUs) {
      const { last, before } = track;
      const next = uniqueBest(observations.flatMap((observation) => {
        const cost = linkCost(observation, last, before);
        return cost === null ? [] : [{ value: observation, cost, where: observation.fitted }];
      }));
      if (next) {
        mark(next);
        track = { before: last, last: next };
      }
      continue;
    }
    track = undefined;

    const previous = seeds;
    seeds = observations.map((tail) => {
      const best = uniqueBest(previous.flatMap((path) => {
        const cost = linkCost(tail, path.tail, path.points.at(-2));
        if (cost === null) return [];
        // Keep the shortest qualifying suffix, including the point just before the time boundary.
        let start = Math.max(0, path.points.length + 1 - seedLimit);
        while (path.points.length - start >= confirmationPoints
          && timeUs - path.points[start + 1].timeUs >= confirmationUs) start++;
        const points = [...path.points.slice(start), tail];
        // The first link chooses a neighbour by distance. It has no prediction residual yet.
        const error = points.length === 2 ? 0 : (path.error * (points.length - 3) + cost) / (points.length - 2);
        return [{ value: { tail, points, error }, cost: cost - 4 * path.points.length, where: path.tail.fitted }];
      }));
      return best ?? { tail, points: [tail], error: 0 };
    });
    const match = uniqueBest(seeds.flatMap((path) => {
      const first = path.points[0];
      if (path.points.length < confirmationPoints || timeUs - first.timeUs < confirmationUs || path.error > 16
        || !path.points.some(({ fitted }) => distance(fitted, first.fitted) >= 12)) return [];
      return [{ value: path, cost: path.error - Math.min(150, path.tail.strength) / 150, where: path.tail.fitted }];
    }));
    if (match) {
      segment++;
      for (const point of match.points) mark(point);
      track = { before: match.points.at(-2), last: match.tail };
      seeds = [];
    }
  }
  return output;
}
