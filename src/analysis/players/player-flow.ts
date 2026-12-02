import type { IndexedFrame } from '../../measurement/contracts';
import type { PresentationReviewMedia } from '../../media/contracts';
import { MediaError } from '../../media/media-error';
import type { AvcFrameSelection } from '../../media/scan-avc';
import type {
  DetectedCourt, FlowProgress, PlayerDetectionSample, PlayerDetectorSettings, PlayerFrameEvidence,
} from '../../flow/badminton';

export interface PlayerFlowOpen {
  readonly kind: 'open';
  readonly recording: File;
  readonly framingId: string;
  readonly playbackOffsetUs: number;
  readonly frameCount: number;
  readonly assets: string;
}

export type PlayerFlowJob = {
  readonly court: DetectedCourt;
  readonly frames: readonly AvcFrameSelection[];
} & (
  | { readonly kind: 'prepare'; readonly cutPeriodUs: number }
  | { readonly kind: 'detect'; readonly evidence: readonly PlayerFrameEvidence[]; readonly settings: PlayerDetectorSettings }
);

export type PlayerFlowRequest = PlayerFlowOpen | PlayerFlowJob | { readonly kind: 'close' };

type PlayerFlowResult =
  | { readonly kind: 'prepared'; readonly frames: readonly PlayerFrameEvidence[] }
  | { readonly kind: 'detected'; readonly frames: readonly PlayerDetectionSample[] };

export type PlayerFlowMessage =
  | PlayerFlowResult
  | { readonly kind: 'progress'; readonly done: number; readonly total: number }
  | { readonly kind: 'failed'; readonly message: string; readonly mediaIssue?: MediaError['issue'] };

function frameSelection(frames: readonly IndexedFrame[]): readonly AvcFrameSelection[] {
  return frames.map(({ id, ordinal, presentationUs }) => ({ id, ordinal, presentationUs }));
}

export function createPlayerAnalysisHost(media: PresentationReviewMedia) {
  let worker: Worker | undefined;
  let rejectActive: ((error: unknown) => void) | undefined;
  let disposed = false;

  function stopWorker() {
    worker?.terminate();
    worker = undefined;
  }

  async function run(job: PlayerFlowJob, signal: AbortSignal, onProgress: FlowProgress): Promise<PlayerFlowResult> {
    signal.throwIfAborted();
    if (disposed) throw new DOMException('The recording analysis was closed.', 'AbortError');
    if (rejectActive) throw new Error('The previous player analysis stage is still running.');
    if (!worker) {
      const assets = new URL(`${import.meta.env.BASE_URL}player-model/`, location.href).href;
      worker = new Worker(new URL('./player-flow.worker.ts', import.meta.url), { type: 'module' });
      try {
        worker.postMessage({
          kind: 'open', recording: media.recording, framingId: media.framingId,
          playbackOffsetUs: media.playbackOffsetUs, frameCount: media.index.frames.length, assets,
        } satisfies PlayerFlowOpen);
      } catch (error) {
        stopWorker();
        throw error;
      }
    }
    const activeWorker = worker;
    return new Promise<PlayerFlowResult>((resolve, reject) => {
      function finish() {
        signal.removeEventListener('abort', abort);
        activeWorker.onmessage = null;
        activeWorker.onerror = null;
        activeWorker.onmessageerror = null;
        rejectActive = undefined;
      }

      function fail(error: unknown) {
        finish();
        stopWorker();
        reject(error);
      }

      function abort() {
        fail(signal.reason);
      }

      signal.addEventListener('abort', abort, { once: true });
      rejectActive = fail;
      activeWorker.onmessage = ({ data }: MessageEvent<PlayerFlowMessage>) => {
        if (data.kind === 'progress') {
          onProgress(data.done, data.total);
        } else if (data.kind === 'failed') {
          const issue = data.mediaIssue;
          const stage = issue?.stage;
          fail(issue && (stage === 'decoder' || stage === 'timing')
            ? new MediaError(stage, issue.code, issue.message)
            : new Error(data.message));
        } else {
          finish();
          resolve(data);
        }
      };
      activeWorker.onerror = () => fail(new Error('The player analysis worker could not finish.'));
      activeWorker.onmessageerror = () => fail(new Error('The browser could not read player analysis results.'));
      try {
        activeWorker.postMessage(job);
      } catch (error) {
        fail(error);
      }
    });
  }

  return {
    async prepare(court: DetectedCourt, frames: readonly IndexedFrame[], cutPeriodUs: number,
      signal: AbortSignal, onProgress: FlowProgress): Promise<readonly PlayerFrameEvidence[]> {
      const result = await run({ kind: 'prepare', court, frames: frameSelection(frames), cutPeriodUs }, signal, onProgress);
      if (result.kind !== 'prepared') throw new Error('The player worker returned an unexpected preparation result.');
      return result.frames;
    },
    async detect(court: DetectedCourt, frames: readonly IndexedFrame[], evidence: readonly PlayerFrameEvidence[],
      settings: PlayerDetectorSettings, signal: AbortSignal, onProgress: FlowProgress): Promise<readonly PlayerDetectionSample[]> {
      const result = await run({ kind: 'detect', court, frames: frameSelection(frames), evidence, settings }, signal, onProgress);
      if (result.kind !== 'detected') throw new Error('The player worker returned an unexpected detection result.');
      return result.frames;
    },
    dispose() {
      disposed = true;
      if (rejectActive) {
        rejectActive(new DOMException('The recording analysis was closed.', 'AbortError'));
      } else if (worker) {
        worker.postMessage({ kind: 'close' } satisfies PlayerFlowRequest);
        worker = undefined;
      }
    },
  };
}
