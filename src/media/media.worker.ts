/// <reference lib="webworker" />

import { openAvcSource, openPresentationAvcSource } from './avc-source';
import { FrameReader } from './frame-reader';
import { aborted, failureIssue, MediaError } from './media-error';
import type { MediaRequest, MediaResponse } from './messages';

const worker = self as unknown as DedicatedWorkerGlobalScope;
const requests = new Map<number, AbortController>();
let queue = Promise.resolve();
let reader: FrameReader | undefined;

function send(message: MediaResponse, transfer: Transferable[] = []): void {
  worker.postMessage(message, transfer);
}

worker.onmessage = ({ data: request }: MessageEvent<MediaRequest>) => {
  if (request.type === 'dispose') {
    for (const controller of requests.values()) controller.abort(aborted());
    reader?.dispose();
    reader = undefined;
    worker.close();
    return;
  }
  if (request.type === 'cancel') {
    requests.get(request.id)?.abort(aborted());
    return;
  }
  const controller = new AbortController();
  requests.set(request.id, controller);
  const { signal } = controller;
  queue = queue.then(async () => {
    try {
      signal.throwIfAborted();
      if (request.type === 'open') {
        const source = request.manifest
          ? await openAvcSource(request.recording, request.manifest, signal)
          : await openPresentationAvcSource(request.recording, signal);
        reader = new FrameReader(request.recording, source);
        await reader.probe(signal);
        send({ type: 'opened', id: request.id, media: source.metadata });
      } else {
        if (!reader) throw new MediaError('decoder', 'media-session-closed', 'Reopen the recording to review its frames.');
        const bitmap = await reader.read(request.frameId, signal);
        try {
          signal.throwIfAborted();
          send({ type: 'frame', id: request.id, bitmap }, [bitmap]);
        } catch (error) {
          bitmap.close();
          throw error;
        }
      }
    } catch (error) {
      if (request.type === 'open') {
        reader?.dispose();
        reader = undefined;
      }
      if (!signal.aborted) send({ type: 'failed', id: request.id, issue: failureIssue(error) });
    } finally {
      requests.delete(request.id);
    }
  });
};
