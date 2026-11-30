import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import { invertMatrix3, projectPoint, type Matrix3, type Point } from '../../geometry/projective';
import { sameOriginFetch } from '../../media/same-origin-fetch';
import { scanAvc } from '../../media/scan-avc';
import type { PlayerTrackingMessage, PlayerTrackingRequest } from './track-players';
import { createCourtFrameAligner } from '../court/court-alignment';
import { calibrateCourt, courtMidpointY, doublesCourt } from '../court/court-geometry';
import { detectVideoCuts, readPlayerAppearance } from './player-image-evidence';
import { createPlayerTracker, type PlayerDetection, type TrackedPlayers } from './assemble-player-tracks';

const samplingPeriodUs = 166_667;
const cutSamplingPeriodUs = 66_000;
const previewIntervalMs = 750;
self.fetch = sameOriginFetch(self.fetch.bind(self), self.location.href);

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

function detectPlayers(
  detector: ObjectDetector, region: ReturnType<typeof nearPlayerRegion>,
  toCourt: Matrix3, toSource: Matrix3, netY: number, offset: Point | undefined,
): PlayerDetection[] {
  const { x, y, width, height, canvas, context } = region;
  const { detections } = detector.detect(canvas);
  const players: PlayerDetection[] = [];
  for (const { boundingBox: box, categories } of detections) {
    if (!box || box.height < 15 || box.originY + box.height >= canvas.height - 2) continue;
    const groundPx = {
      x: x + (box.originX + box.width / 2) * width / canvas.width - (offset?.x ?? 0),
      y: y + (box.originY + box.height) * height / canvas.height - (offset?.y ?? 0),
    };
    const position = projectPoint(toCourt, groundPx);
    if (!position || position.y >= netY) continue;
    const depth = Math.abs(toSource[6] * position.x + toSource[7] * position.y + toSource[8]);
    const appearance = readPlayerAppearance(box, context, height / canvas.height, depth);
    const headPx = { x: groundPx.x, y: y + box.originY * height / canvas.height - (offset?.y ?? 0) };
    players.push({ groundPx, headPx, confidence: categories[0].score, ...appearance });
  }
  return players;
}

async function analyze({
  recording, corners, width, height, assets, startUs, endUs, alignment, netY = courtMidpointY,
}: PlayerTrackingRequest) {
  const toCourt = calibrateCourt(corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  const tracker = createPlayerTracker(corners, startUs, { netY });
  if (!toCourt || !toSource || !tracker) return { status: 'unavailable', reason: 'insufficient-evidence' } as const;
  const net = [projectPoint(toSource, { x: 0, y: netY })!, projectPoint(toSource, { x: doublesCourt.widthM, y: netY })!];
  const region = nearPlayerRegion([corners[0], corners[1], ...net], width, height);
  const { x, y, width: cropWidth, height: cropHeight, canvas, context } = region;
  const runtime = await FilesetResolver.forVisionTasks(assets, true);
  const detector = await ObjectDetector.createFromOptions(runtime, {
    runningMode: 'IMAGE', baseOptions: { modelAssetPath: new URL('efficientdet_lite0_int8.tflite', assets).href },
    canvas: new OffscreenCanvas(1, 1), scoreThreshold: 0.28, maxResults: 5, categoryAllowlist: ['person'],
  });
  try {
    const isCut = detectVideoCuts();
    const alignFrame = alignment && createCourtFrameAligner(alignment, width, height);
    let cutPending = false;
    let nextCutSampleUs = -Infinity;
    let lastPreviewAttempt = -Infinity;
    let lastPreviewEndUs = -Infinity;
    let progressPercent = -1;
    await scanAvc(recording, samplingPeriodUs, (frame, index, progress) => {
      const percent = Math.floor(progress * 100);
      function updateProgress(preview?: TrackedPlayers) {
        if (preview || percent > progressPercent) {
          send({ type: 'progress', fraction: progress, preview });
          progressPercent = percent;
        }
      }
      const offset = alignFrame?.(frame);
      if (offset === null) {
        cutPending = true;
        updateProgress();
        return;
      }
      context.drawImage(frame, x, y, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      const players = detectPlayers(detector, region, toCourt, toSource, netY, offset);
      const timeUs = index.presentationUs;
      tracker.addFrame({ frameId: index.id, timeUs, players, cutBefore: cutPending });
      cutPending = false;
      const now = performance.now();
      let preview: TrackedPlayers | undefined;
      if (timeUs - startUs >= 750_000 && progress < 1 && now - lastPreviewAttempt >= previewIntervalMs) {
        lastPreviewAttempt = now;
        const result = tracker.snapshot(timeUs);
        if (result.status === 'tracked' && result.endUs > lastPreviewEndUs) {
          preview = result;
          lastPreviewEndUs = result.endUs;
        }
      }
      updateProgress(preview);
    }, new AbortController().signal, (frame, selected) => {
      if (!selected && frame.timestamp < nextCutSampleUs) return;
      if (isCut(frame)) cutPending = true;
      nextCutSampleUs = frame.timestamp + cutSamplingPeriodUs;
    });
    return tracker.snapshot(endUs, true);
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
