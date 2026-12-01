import type { ReviewMedia } from '../../media/contracts';
import type { IndexedFrame } from '../../measurement/contracts';
import { mapQuad, type Point } from '../../geometry/projective';
import { readCourtLuminance } from './court-alignment';
import type { CourtEvidence } from './court-image-evidence';
import type { AutomaticCourtResult } from './find-active-court';

export type { AutomaticCourtResult } from './find-active-court';

export function selectCourtFrames(frames: readonly IndexedFrame[]): readonly IndexedFrame[] {
  const count = Math.min(frames.length, 13);
  return Array.from({ length: count }, (_, index) => frames[Math.floor((index + 0.5) * frames.length / count)]);
}

export async function detectCourt(
  media: ReviewMedia, signal?: AbortSignal, frames = selectCourtFrames(media.index.frames),
): Promise<AutomaticCourtResult> {
  const { width, height } = media.geometry;
  const scale = Math.min(1, 720 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('The browser could not read video pixels.');

  const sampleCount = frames.length;
  const samples: Uint8Array[] = [];
  let color: Uint8ClampedArray | undefined;
  for (let index = 0; index < sampleCount; index++) {
    signal?.throwIfAborted();
    const frame = frames[index];
    const bitmap = await media.readFrame(frame.id, signal);
    try {
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const luminance = new Uint8Array(canvas.width * canvas.height);
      readCourtLuminance(pixels, luminance);
      if (index === Math.floor(sampleCount / 2)) color = pixels;
      samples.push(luminance);
    } finally {
      bitmap.close();
    }
  }

  signal?.throwIfAborted();
  const evidence: CourtEvidence = { width: canvas.width, height: canvas.height, samples, color };
  const worker = new Worker(new URL('./court-detection.worker.ts', import.meta.url), { type: 'module' });
  let abort: (() => void) | undefined;
  const result = await new Promise<AutomaticCourtResult>((resolve, reject) => {
    abort = () => reject(signal?.reason);
    worker.onmessage = ({ data }: MessageEvent<AutomaticCourtResult>) => resolve(data);
    worker.onerror = () => reject(new Error('Court detection could not be completed.'));
    worker.onmessageerror = () => reject(new Error('The browser could not read the court result.'));
    signal?.addEventListener('abort', abort, { once: true });
    const pixels = samples.map(({ buffer }) => buffer);
    if (color) pixels.push(color.buffer);
    worker.postMessage(evidence, pixels);
  }).finally(() => {
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  });

  if (result.status !== 'detected') return result;
  const toSource = ({ x, y }: Point) => ({ x: x * width / canvas.width, y: y * height / canvas.height });
  return {
    ...result,
    corners: mapQuad(result.corners, toSource),
    lines: result.lines.map(([first, second]) => [toSource(first), toSource(second)]),
    ...(result.net && { net: mapQuad(result.net, toSource) }),
  };
}
