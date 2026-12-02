import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import type { PlayerAssets } from './player-assets';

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
