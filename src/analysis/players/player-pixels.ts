import { FilesetResolver, ObjectDetector, type BoundingBox } from '@mediapipe/tasks-vision';
import type { PlayerAssets } from './player-assets';
import { projectPoint, type Matrix3, type Point, type Quad } from '../../geometry/projective';
import { createCourtFrameAligner, type CourtAlignment } from '../court/court-alignment';
import { doublesCourt } from '../court/court-geometry';
import type { PlayerDetection } from './assemble-player-tracks';
import { detectVideoCuts, readPlayerAppearance } from './player-image-evidence';

export function createPlayerImageRegion(x: number, y: number, width: number, height: number) {
  if (width <= 0 || height <= 0) throw new Error('The player detection region did not fit the recording image.');
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Player tracking could not prepare the video image.');
  return {
    x, y, width, height, canvas, context,
    draw(frame: VideoFrame) {
      context.drawImage(frame, x, y, width, height, 0, 0, canvas.width, canvas.height);
    },
  };
}

export function createNearPlayerRegion(corners: Quad<Point>, toSource: Matrix3, netY: number, width: number, height: number) {
  const leftNet = projectPoint(toSource, { x: 0, y: netY });
  const rightNet = projectPoint(toSource, { x: doublesCourt.widthM, y: netY });
  if (!leftNet || !rightNet) throw new Error('The fitted court could not locate the near-side player region.');
  const floor = [corners[0], corners[1], leftNet, rightNet];
  const x = Math.max(0, Math.floor(Math.min(...floor.map((point) => point.x)) - width * 0.05));
  const right = Math.min(width, Math.ceil(Math.max(...floor.map((point) => point.x)) + width * 0.05));
  const y = Math.max(0, Math.floor(Math.min(...floor.map((point) => point.y)) - height * 0.39));
  const bottom = Math.min(height, Math.ceil(Math.max(...floor.map((point) => point.y)) + height * 0.04));
  return createPlayerImageRegion(x, y, right - x, bottom - y);
}

export type PlayerImageRegion = ReturnType<typeof createPlayerImageRegion>;

export function projectPlayerDetection(
  box: BoundingBox, confidence: number, region: PlayerImageRegion,
  toCourt: Matrix3, toSource: Matrix3, netY: number, offset: Point,
): PlayerDetection | null {
  const { x, y, width, height, canvas, context } = region;
  if (box.height < 15 || box.originY + box.height >= canvas.height - 2) return null;
  const groundPx = {
    x: x + (box.originX + box.width / 2) * width / canvas.width - offset.x,
    y: y + (box.originY + box.height) * height / canvas.height - offset.y,
  };
  const position = projectPoint(toCourt, groundPx);
  if (!position || position.y >= netY) return null;
  const depth = Math.abs(toSource[6] * position.x + toSource[7] * position.y + toSource[8]);
  const appearance = readPlayerAppearance(box, context, height / canvas.height, depth);
  const headPx = { x: groundPx.x, y: y + box.originY * height / canvas.height - offset.y };
  return { groundPx, headPx, confidence, ...appearance };
}

export async function createPersonDetector(assets: PlayerAssets, scoreThreshold: number, maxResults: number) {
  // The resolver adds its own slash. Android's asset loader uses the exact path.
  const runtime = typeof assets === 'string' ? await FilesetResolver.forVisionTasks(assets.replace(/\/$/, ''), true)
    : { wasmLoaderPath: assets.wasmLoaderPath, wasmBinaryPath: assets.wasmBinaryPath };
  const modelAssetPath = typeof assets === 'string' ? new URL('efficientdet_lite0_int8.tflite', assets).href : assets.modelAssetPath;
  return ObjectDetector.createFromOptions(runtime, {
    runningMode: 'IMAGE', baseOptions: { modelAssetPath },
    canvas: new OffscreenCanvas(1, 1), scoreThreshold, maxResults, categoryAllowlist: ['person'],
  });
}

export function createPlayerFrameEvidence(alignment: CourtAlignment | undefined, width: number, height: number, periodUs: number) {
  const isCut = detectVideoCuts();
  const alignFrame = alignment && createCourtFrameAligner(alignment, width, height);
  let cutPending = false;
  let nextCutSampleUs = -Infinity;
  return {
    inspect(frame: VideoFrame, selected: boolean) {
      if (!selected && frame.timestamp < nextCutSampleUs) return;
      if (isCut(frame)) cutPending = true;
      nextCutSampleUs = frame.timestamp + periodUs;
    },
    sample(frame: VideoFrame) {
      const offset = alignFrame ? alignFrame(frame) : { x: 0, y: 0 };
      if (offset === null) cutPending = true;
      const cutBefore = cutPending;
      if (offset !== null) cutPending = false;
      return { offset, cutBefore };
    },
  };
}
