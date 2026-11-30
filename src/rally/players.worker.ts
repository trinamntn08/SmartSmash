import { FilesetResolver, ObjectDetector, type BoundingBox } from '@mediapipe/tasks-vision';
import { invertMatrix3, projectPoint, type Point } from '../geometry/projective';
import { sameOriginFetch } from '../media/same-origin-fetch';
import { scanAvc } from '../media/scan-avc';
import type { PlayerTrackingMessage, PlayerTrackingRequest } from './automatic-players';
import { calibrateCourt, doublesCourt } from './court';
import { createPlayerTracker, type PlayerDetection } from './player-tracker';

const samplingPeriodUs = 166_667;
const previewIntervalMs = 750;
self.fetch = sameOriginFetch(self.fetch.bind(self), self.location.href);

function shirtColor(box: BoundingBox, context: OffscreenCanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const x = Math.round(box.originX + box.width / 2);
  const y = Math.round(box.originY + box.height * 0.34);
  const radius = Math.max(1, Math.min(6, Math.floor(box.width * 0.13)));
  if (x < radius || y < radius || x + radius >= width || y + radius >= height) return null;
  const { data } = context.getImageData(x - radius, y - radius, radius * 2 + 1, radius * 2 + 1);
  const channels = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) channels[channel] += data[i + channel];
  }
  const [red, green, blue] = channels.map((channel) => channel / (255 * data.length / 4));
  return [red, green, blue] as const;
}

function send(message: PlayerTrackingMessage): void {
  self.postMessage(message);
}

function nearPlayerRegion(floor: readonly Point[], width: number, height: number) {
  const x = Math.max(0, Math.floor(Math.min(...floor.map((point) => point.x)) - width * 0.05));
  const right = Math.min(width, Math.ceil(Math.max(...floor.map((point) => point.x)) + width * 0.05));
  const y = Math.max(0, Math.floor(Math.min(...floor.map((point) => point.y)) - height * 0.39));
  const bottom = Math.min(height, Math.ceil(Math.max(...floor.map((point) => point.y)) + height * 0.04));
  const scale = Math.min(1, 1024 / Math.max(right - x, bottom - y));
  const canvas = new OffscreenCanvas(Math.round((right - x) * scale), Math.round((bottom - y) * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Player tracking could not prepare the video image.');
  return { x, y, width: right - x, height: bottom - y, canvas, context };
}

async function analyze({ recording, corners, width, height, assets, startUs, endUs }: PlayerTrackingRequest) {
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  const tracker = createPlayerTracker(corners, startUs);
  if (!toCourt || !toSource || !tracker) return { status: 'unavailable', reason: 'insufficient-evidence' } as const;
  const netY = doublesCourt.lengthM / 2;
  const net = [projectPoint(toSource, { x: 0, y: netY })!, projectPoint(toSource, { x: doublesCourt.widthM, y: netY })!];
  const { x, y, width: cropWidth, height: cropHeight, canvas, context } = nearPlayerRegion([corners[0], corners[1], ...net], width, height);
  const runtime = await FilesetResolver.forVisionTasks(assets, true);
  const detector = await ObjectDetector.createFromOptions(runtime, {
    runningMode: 'IMAGE', baseOptions: { modelAssetPath: new URL('efficientdet_lite0_int8.tflite', assets).href },
    canvas: new OffscreenCanvas(1, 1), scoreThreshold: 0.28, maxResults: 5, categoryAllowlist: ['person'],
  });
  try {
    let lastPreviewAttempt = -Infinity;
    let progressPercent = -1;
    await scanAvc(recording, samplingPeriodUs, (frame, index, progress) => {
      context.drawImage(frame, x, y, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      const { detections } = detector.detect(canvas);
      const players: PlayerDetection[] = [];
      for (const { boundingBox: box, categories } of detections) {
        if (!box || box.height < 15 || box.originY + box.height >= canvas.height - 2) continue;
        const groundPx = {
          x: x + (box.originX + box.width / 2) * cropWidth / canvas.width,
          y: y + (box.originY + box.height) * cropHeight / canvas.height,
        };
        const position = projectPoint(toCourt, groundPx);
        if (!position || position.y >= netY) continue;
        players.push({ groundPx, confidence: categories[0].score, shirt: shirtColor(box, context) });
      }
      const throughUs = index.presentationUs;
      tracker.addFrame({ frameId: index.id, timeUs: throughUs, players });
      const now = performance.now();
      let preview;
      // Throttle snapshots independently from progress. The final result replaces a snapshot at the last sample.
      if (throughUs - startUs >= 750_000 && progress < 1 && now - lastPreviewAttempt >= previewIntervalMs) {
        lastPreviewAttempt = now;
        const result = tracker.snapshot(throughUs);
        if (result.status === 'tracked') preview = result;
      }
      const percent = Math.floor(progress * 100);
      if (preview || percent > progressPercent) {
        send({ type: 'progress', fraction: progress, preview });
        progressPercent = percent;
      }
    }, new AbortController().signal);
    return tracker.snapshot(endUs);
  } finally {
    detector.close();
  }
}

self.onmessage = ({ data }: MessageEvent<PlayerTrackingRequest>) => {
  void analyze(data).then((result) => send({ type: 'result', result })).catch((error: unknown) => {
    console.warn('Player tracking could not finish.', error);
    send({ type: 'result', result: { status: 'unavailable', reason: 'model-unavailable' } });
  });
};
