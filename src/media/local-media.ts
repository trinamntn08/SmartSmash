import type { Outcome } from '../measurement/contracts';
import type { ReviewMedia } from './contracts';
import { aborted, failureIssue, MediaError } from './media-error';
import type { MediaRequest, MediaResponse } from './messages';

type Request = Extract<MediaRequest, { type: 'open' | 'read' }>;
type Pending = {
  resolve(response: MediaResponse): void;
  reject(reason: unknown): void;
};

export async function openLocalMedia(
  recording: File,
  manifest: File | null,
  signal?: AbortSignal,
): Promise<Outcome<ReviewMedia>> {
  if (signal?.aborted) throw aborted();
  if (!manifest) {
    return {
      ok: false,
      issue: new MediaError('timing', 'media-unknown-timing',
        'Capture timing is unverified. Select the timing manifest generated with the synthetic recording.').issue,
    };
  }
  return openMedia(recording, manifest, signal);
}

export function openPresentationMedia(recording: File, signal?: AbortSignal): Promise<Outcome<ReviewMedia>> {
  return openMedia(recording, null, signal);
}

async function openMedia(
  recording: File, manifest: File | null, signal?: AbortSignal,
): Promise<Outcome<ReviewMedia>> {
  signal?.throwIfAborted();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./media.worker.ts', import.meta.url), { type: 'module' });
  } catch (error) {
    return { ok: false, issue: failureIssue(error) };
  }
  const pending = new Map<number, Pending>();
  let disposed = false;
  let nextId = 1;

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const request of pending.values()) request.reject(aborted());
    worker.postMessage({ type: 'dispose' } satisfies MediaRequest);
  }

  function failWorker(): void {
    if (disposed) return;
    disposed = true;
    const error = new MediaError('decoder', 'media-worker-failed',
      'The local decoder worker stopped. Open the recording again in desktop Chrome.');
    for (const request of pending.values()) request.reject(error);
    worker.terminate();
  }

  worker.onmessage = ({ data: response }: MessageEvent<MediaResponse>) => {
    const request = pending.get(response.id);
    if (request) {
      request.resolve(response);
    } else if (response.type === 'frame') {
      response.bitmap.close();
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    failWorker();
  };
  worker.onmessageerror = failWorker;

  function send(request: Request, requestSignal?: AbortSignal): Promise<MediaResponse> {
    if (disposed || requestSignal?.aborted) return Promise.reject(aborted());
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        pending.delete(request.id);
        requestSignal?.removeEventListener('abort', cancel);
      };
      const cancel = () => {
        cleanup();
        worker.postMessage({ type: 'cancel', id: request.id } satisfies MediaRequest);
        reject(aborted());
      };
      pending.set(request.id, {
        resolve(response) {
          cleanup();
          resolve(response);
        },
        reject(error) {
          cleanup();
          reject(error);
        },
      });
      requestSignal?.addEventListener('abort', cancel, { once: true });
      try {
        worker.postMessage(request);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  try {
    const response = await send({ type: 'open', id: nextId++, recording, manifest }, signal);
    if (response.type === 'failed') {
      dispose();
      return { ok: false, issue: response.issue };
    }
    if (response.type !== 'opened') {
      response.bitmap.close();
      throw new Error('Unexpected decoder response.');
    }
    if (signal?.aborted) throw aborted();
    async function readFrame(frameId: string, requestSignal?: AbortSignal) {
      const frame = await send({ type: 'read', id: nextId++, frameId }, requestSignal);
      if (frame.type === 'failed') throw new Error(frame.issue.message);
      if (frame.type !== 'frame') throw new Error('Unexpected decoder response.');
      if (disposed || requestSignal?.aborted) {
        frame.bitmap.close();
        throw aborted();
      }
      return frame.bitmap;
    }
    const metadata = response.media;
    const media: ReviewMedia = metadata.timeline === 'presentation'
      ? { ...metadata, readFrame, dispose, recording }
      : { ...metadata, readFrame, dispose };
    return { ok: true, value: media };
  } catch (error) {
    dispose();
    if (signal?.aborted) throw aborted();
    return { ok: false, issue: failureIssue(error) };
  }
}
