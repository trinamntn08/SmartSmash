import type { PlayerTrackingProgress } from '../../flow/badminton';
import type { Point, Quad } from '../../geometry/projective';
import type { ReviewMedia } from '../../media/contracts';
import type { CourtAlignment } from '../court/court-alignment';
import type { AutomaticCourtResult } from '../court/detect-court';
import type { AutomaticPlayersResult } from './assemble-player-tracks';
import { playerAssetDirectory, type PlayerAssets } from './player-assets';

export type { PlayerTrackingProgress } from '../../flow/badminton';

export type { AutomaticPlayersResult, TrackedPlayers } from './assemble-player-tracks';

export interface PlayerTrackingRequest {
  readonly recording: File;
  readonly corners: Quad<Point>;
  readonly width: number;
  readonly height: number;
  readonly assets: PlayerAssets;
  readonly startUs: number;
  readonly endUs: number;
  readonly alignment?: CourtAlignment;
  readonly netY?: number;
}

export type PlayerTrackingMessage =
  | ({ readonly type: 'progress' } & PlayerTrackingProgress)
  | { readonly type: 'result'; readonly result: AutomaticPlayersResult };

export async function trackPlayers(
  media: ReviewMedia, { corners, alignment, netY }: Extract<AutomaticCourtResult, { status: 'detected' }>,
  onProgress: (progress: PlayerTrackingProgress) => void, signal: AbortSignal,
  packagedAssets?: PlayerAssets,
): Promise<AutomaticPlayersResult> {
  signal.throwIfAborted();
  if (media.timeline !== 'presentation') return { status: 'unavailable', reason: 'insufficient-evidence' };
  const { frames } = media.index;
  const first = frames[0];
  const last = frames.at(-1);
  if (!first || !last || last.presentationUs - first.presentationUs < 750_000) {
    return { status: 'unavailable', reason: 'insufficient-evidence' };
  }
  const { width, height } = media.geometry;
  const assets = packagedAssets ?? playerAssetDirectory();
  const worker = new Worker(new URL('./player-tracking.worker.ts', import.meta.url), { type: 'module' });
  let abort: (() => void) | undefined;
  return new Promise<AutomaticPlayersResult>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<PlayerTrackingMessage>) => {
      if (data.type === 'progress') onProgress(data);
      else resolve(data.result);
    };
    worker.onerror = () => resolve({ status: 'unavailable', reason: 'model-unavailable' });
    worker.onmessageerror = () => resolve({ status: 'unavailable', reason: 'model-unavailable' });
    worker.postMessage({
      recording: media.recording, corners, width, height, assets,
      startUs: first.presentationUs, endUs: last.presentationUs, alignment, netY,
    } satisfies PlayerTrackingRequest);
  }).finally(() => {
    if (abort) signal.removeEventListener('abort', abort);
    worker.terminate();
  });
}
