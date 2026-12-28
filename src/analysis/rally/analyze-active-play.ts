import type { Quad, Point } from '../../geometry/projective';
import type { PresentationReviewMedia } from '../../media/contracts';
import type { ActivePlayAnalysis } from './active-play';
import type { AutomaticCourtResult } from '../court/detect-court';
import type { CourtAlignment } from '../court/court-alignment';
import { courtMidpointY } from '../court/court-geometry';
import { playerAssetDirectory, type PlayerAssets } from '../players/player-assets';

export interface ActivePlayRequest {
  readonly recording: File;
  readonly width: number;
  readonly height: number;
  readonly corners: Quad<Point>;
  readonly netY: number;
  readonly alignment?: CourtAlignment;
  readonly assets: PlayerAssets;
}

export type ActivePlayMessage =
  | { readonly type: 'snapshot'; readonly analysis: ActivePlayAnalysis }
  | { readonly type: 'failed' };

export async function analyzeActivePlay(
  media: PresentationReviewMedia,
  court: Extract<AutomaticCourtResult, { status: 'detected' }>,
  publish: (analysis: ActivePlayAnalysis) => void,
  signal: AbortSignal,
  packagedAssets?: PlayerAssets,
): Promise<void> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./active-play.worker.ts', import.meta.url), { type: 'module' });
  let abort: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      const fail = () => reject(new Error('Active-play analysis could not finish.'));
      worker.onmessage = ({ data }: MessageEvent<ActivePlayMessage>) => {
        if (signal.aborted) return;
        if (data.type === 'failed') {
          fail();
          return;
        }
        publish(data.analysis);
        if (data.analysis.complete) resolve();
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      const request: ActivePlayRequest = {
        recording: media.recording, width: media.geometry.width, height: media.geometry.height,
        corners: court.corners, alignment: court.alignment, netY: court.netY ?? courtMidpointY,
        assets: packagedAssets ?? playerAssetDirectory(),
      };
      worker.postMessage(request);
    });
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
