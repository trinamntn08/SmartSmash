import type { IndexedFrame } from '../../measurement/contracts';
import type { PresentationReviewMedia } from '../../media/contracts';
import { MediaError } from '../../media/media-error';
import type { AvcFrameSelection } from '../../media/scan-avc';
import type {
  DetectedCourt, FlowProgress, PlayerDetectionSample, PlayerDetectorSettings, PlayerFrameEvidence,
} from '../badminton';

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
  readonly publishChunks: boolean;
} & (
  | { readonly kind: 'prepare'; readonly cutPeriodUs: number }
  | { readonly kind: 'detect'; readonly evidence?: readonly PlayerFrameEvidence[]; readonly settings: PlayerDetectorSettings }
);

export type PlayerFlowRequest = PlayerFlowOpen | PlayerFlowJob | { readonly kind: 'close' } | { readonly kind: 'end-evidence' }
  | { readonly kind: 'evidence'; readonly rows: readonly PlayerFrameEvidence[] };

type PlayerFlowResult =
  | { readonly kind: 'prepared'; readonly frames: readonly PlayerFrameEvidence[] }
  | { readonly kind: 'detected'; readonly frames: readonly PlayerDetectionSample[] };

export type PlayerFlowMessage =
  | PlayerFlowResult
  | { readonly kind: 'alignment-chunk'; readonly rows: readonly PlayerFrameEvidence[] }
  | { readonly kind: 'detection-chunk'; readonly rows: readonly PlayerDetectionSample[] }
  | { readonly kind: 'progress'; readonly done: number; readonly total: number }
  | { readonly kind: 'failed'; readonly message: string; readonly mediaIssue?: MediaError['issue'] };

function frameSelection(frames: readonly IndexedFrame[]): readonly AvcFrameSelection[] {
  return frames.map(({ id, ordinal, presentationUs }) => ({ id, ordinal, presentationUs }));
}

type AlignmentChunk = (rows: readonly PlayerFrameEvidence[]) => void;
type DetectionChunk = (rows: readonly PlayerDetectionSample[]) => void;
type EvidenceStream = AsyncIterable<readonly PlayerFrameEvidence[]>;

export function createPlayerAnalysisHost(media: PresentationReviewMedia) {
  // A streaming detector can wait for evidence while alignment has its own decoder.
  // Keep at most one warm worker of each kind when concurrent jobs have finished.
  const idle = new Map<PlayerFlowJob['kind'], Worker>();
  const active = new Set<(error: unknown) => void>();
  let disposed = false;

  function acquire(kind: PlayerFlowJob['kind']) {
    const cached = idle.get(kind);
    if (cached) {
      idle.delete(kind);
      return cached;
    }
    const assets = new URL(`${import.meta.env.BASE_URL}player-model/`, location.href).href;
    const worker = new Worker(new URL('./player-flow.worker.ts', import.meta.url), { type: 'module' });
    try {
      worker.postMessage({
        kind: 'open', recording: media.recording, framingId: media.framingId,
        playbackOffsetUs: media.playbackOffsetUs, frameCount: media.index.frames.length, assets,
      } satisfies PlayerFlowOpen);
    } catch (error) {
      worker.terminate();
      throw error;
    }
    return worker;
  }

  async function run(job: PlayerFlowJob, signal: AbortSignal, onProgress: FlowProgress, options: {
    alignment?: AlignmentChunk; detections?: DetectionChunk; evidence?: EvidenceStream;
  }): Promise<PlayerFlowResult> {
    signal.throwIfAborted();
    if (disposed) throw new DOMException('The recording analysis was closed.', 'AbortError');
    const worker = acquire(job.kind);
    return new Promise<PlayerFlowResult>((resolve, reject) => {
      let iterator: AsyncIterator<readonly PlayerFrameEvidence[]> | undefined;

      function finish() {
        signal.removeEventListener('abort', abort);
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        active.delete(fail);
      }

      function fail(error: unknown) {
        if (!active.has(fail)) return;
        finish();
        worker.terminate();
        reject(error);
        void iterator?.return?.().catch(() => undefined);
      }

      function abort() { fail(signal.reason); }

      async function feed(evidence: EvidenceStream) {
        iterator = evidence[Symbol.asyncIterator]();
        while (active.has(fail)) {
          const next = await iterator.next();
          if (!active.has(fail)) return;
          if (next.done) {
            worker.postMessage({ kind: 'end-evidence' } satisfies PlayerFlowRequest);
            return;
          }
          worker.postMessage({ kind: 'evidence', rows: next.value } satisfies PlayerFlowRequest);
        }
      }

      active.add(fail);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<PlayerFlowMessage>) => {
        try {
          switch (data.kind) {
            case 'progress': onProgress(data.done, data.total); break;
            case 'alignment-chunk': options.alignment?.(data.rows); break;
            case 'detection-chunk': options.detections?.(data.rows); break;
            case 'failed': {
              const issue = data.mediaIssue;
              const stage = issue?.stage;
              fail(issue && (stage === 'decoder' || stage === 'timing')
                ? new MediaError(stage, issue.code, issue.message) : new Error(data.message));
              break;
            }
            case 'prepared':
            case 'detected':
              if (idle.has(job.kind)) worker.postMessage({ kind: 'close' } satisfies PlayerFlowRequest);
              else idle.set(job.kind, worker);
              finish();
              resolve(data);
              break;
          }
        } catch (error) {
          fail(error);
        }
      };
      worker.onerror = () => fail(new Error('The player analysis worker could not finish.'));
      worker.onmessageerror = () => fail(new Error('The browser could not read player analysis results.'));
      try {
        worker.postMessage(job);
        if (options.evidence) void feed(options.evidence).catch(fail);
      } catch (error) {
        fail(error);
      }
    });
  }

  async function detect(court: DetectedCourt, frames: readonly IndexedFrame[], evidence: readonly PlayerFrameEvidence[] | EvidenceStream,
    settings: PlayerDetectorSettings, signal: AbortSignal, onProgress: FlowProgress, onChunk?: DetectionChunk) {
    const stream = Symbol.asyncIterator in evidence;
    const result = await run({
      kind: 'detect', court, frames: frameSelection(frames), evidence: stream ? undefined : evidence, settings,
      publishChunks: Boolean(onChunk),
    }, signal, onProgress, { detections: onChunk, evidence: stream ? evidence : undefined });
    if (result.kind !== 'detected') throw new Error('The player worker returned an unexpected detection result.');
    return result.frames;
  }

  return {
    async prepare(court: DetectedCourt, frames: readonly IndexedFrame[], cutPeriodUs: number,
      signal: AbortSignal, onProgress: FlowProgress, onChunk?: AlignmentChunk): Promise<readonly PlayerFrameEvidence[]> {
      const result = await run({
        kind: 'prepare', court, frames: frameSelection(frames), cutPeriodUs, publishChunks: Boolean(onChunk),
      }, signal, onProgress, { alignment: onChunk });
      if (result.kind !== 'prepared') throw new Error('The player worker returned an unexpected preparation result.');
      return result.frames;
    },
    detect,
    detectStream: detect,
    dispose() {
      disposed = true;
      for (const fail of active) fail(new DOMException('The recording analysis was closed.', 'AbortError'));
      for (const worker of idle.values()) worker.postMessage({ kind: 'close' } satisfies PlayerFlowRequest);
      idle.clear();
    },
  };
}
