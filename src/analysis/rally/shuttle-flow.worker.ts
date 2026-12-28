import { openPresentationAvcSource } from '../../media/avc-source';
import { MediaError } from '../../media/media-error';
import { scanOpenedAvc } from '../../media/scan-avc';
import { readCourtLuminance } from '../court/court-alignment';
import type { ShuttleCandidate, ShuttleCandidateSample } from '../badminton';
import { createShuttleFrameAlignment } from './shuttle-alignment';
import { createMovingShuttleDetector } from './shuttle-flight';
import type { ShuttleFlowReply, ShuttleFlowRequest } from './shuttle-flow';

function send(message: ShuttleFlowReply) {
  self.postMessage(message);
}

async function detect({ recording, framingId, playbackOffsetUs, frameCount, court, frames, maxCandidates, nativePixels }: ShuttleFlowRequest) {
  const { signal } = new AbortController();
  const source = await openPresentationAvcSource(recording, signal);
  const { metadata } = source;
  if (metadata.timeline !== 'presentation' || metadata.framingId !== framingId || metadata.playbackOffsetUs !== playbackOffsetUs
    || metadata.index.frames.length !== frameCount) {
    throw new MediaError('decoder', 'media-source-mismatch', 'Shuttle detection could not match the open recording.');
  }

  const { width, height } = metadata.geometry;
  const scale = nativePixels ? 1 : Math.min(1, 960 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Shuttle detection could not prepare the recording image.');
  const sx = canvas.width / width;
  const sy = canvas.height / height;
  const pick = createMovingShuttleDetector(canvas.width, canvas.height,
    court.corners.map(({ x, y }) => ({ x: x * sx, y: y * sy })), maxCandidates);
  const inspectAlignment = createShuttleFrameAlignment(court.alignment, width, height);
  let current = new Uint8Array(canvas.width * canvas.height);
  let previous = new Uint8Array(current.length);
  let previousUs = -Infinity;
  let percent = 0;
  const samples: ShuttleCandidateSample[] = [];

  send({ kind: 'progress', done: 0 });
  await scanOpenedAvc(recording, source, frames, (image, { id, presentationUs }, progress) => {
    const { offset, cutBefore } = inspectAlignment(image);
    const candidates: ShuttleCandidate[] = [];
    if (cutBefore || !offset) {
      previousUs = -Infinity;
    } else {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, -offset.x * sx, -offset.y * sy, canvas.width, canvas.height);
      readCourtLuminance(context.getImageData(0, 0, canvas.width, canvas.height).data, current);
      if (presentationUs - previousUs <= 112_000) {
        for (const spot of pick(current, previous)) {
          const x = spot.x / sx + offset.x;
          const y = spot.y / sy + offset.y;
          if (x >= 0 && x < width && y >= 0 && y < height) {
            candidates.push({ point: { x, y }, strength: Math.max(0, spot.brightness) });
          }
        }
      }
      [current, previous] = [previous, current];
      previousUs = presentationUs;
    }
    samples.push({ frameId: id, timeUs: presentationUs, offset, cutBefore, candidates });
    const nextPercent = Math.floor(progress * 100);
    if (nextPercent > percent) {
      send({ kind: 'progress', done: samples.length });
      percent = nextPercent;
    }
  }, signal, undefined, undefined, nativePixels);
  send({ kind: 'complete', samples });
}

self.onmessage = ({ data }: MessageEvent<ShuttleFlowRequest>) => {
  void detect(data).catch((error: unknown) => send({
    kind: 'failed', message: error instanceof Error ? error.message : 'Shuttle detection stopped unexpectedly.',
    ...(error instanceof MediaError ? { mediaIssue: error.issue } : {}),
  }));
};
