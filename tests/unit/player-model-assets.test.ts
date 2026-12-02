import { afterEach, expect, it, vi } from 'vitest';
import { preparePackagedPlayerAssets } from '../../src/analysis/players/player-assets';
import { createPersonDetector } from '../../src/analysis/players/player-detector';

const { forVisionTasks, createFromOptions } = vi.hoisted(() => ({
  forVisionTasks: vi.fn().mockResolvedValue({ wasmLoaderPath: 'canonical-loader.js' }),
  createFromOptions: vi.fn().mockResolvedValue({ close() {} }),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks },
  ObjectDetector: { createFromOptions },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('passes an exact player model directory to the WebView asset resolver', async () => {
  vi.stubGlobal('OffscreenCanvas', class {});
  const directory = 'https://appassets.androidplatform.net/player-model/';
  await createPersonDetector(directory, 0.28, 12);
  expect(forVisionTasks).toHaveBeenCalledWith('https://appassets.androidplatform.net/player-model', true);
  expect(createFromOptions).toHaveBeenCalledWith({ wasmLoaderPath: 'canonical-loader.js' }, expect.objectContaining({
    baseOptions: { modelAssetPath: `${directory}efficientdet_lite0_int8.tflite` },
    scoreThreshold: 0.28, maxResults: 12, categoryAllowlist: ['person'],
  }));
});

it('provides local blob assets to packaged workers and releases the URLs with the recording', async () => {
  const origin = 'https://appassets.androidplatform.net';
  const signal = new AbortController().signal;
  vi.stubGlobal('location', { href: `${origin}/index.html?preview=android` });
  const fetch = vi.fn(async (_url: URL) => new Response(new Blob(['asset'])));
  vi.stubGlobal('fetch', fetch);
  const revoked = vi.spyOn(URL, 'revokeObjectURL');

  const prepared = await preparePackagedPlayerAssets(signal);
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
    `${origin}/player-model/vision_wasm_module_internal.js`,
    `${origin}/player-model/vision_wasm_module_internal.wasm`,
    `${origin}/player-model/efficientdet_lite0_int8.tflite`,
  ]);
  const urls = Object.values(prepared.assets);
  expect(urls.every((url) => url.startsWith('blob:'))).toBe(true);
  expect(revoked).not.toHaveBeenCalled();
  prepared.dispose();
  expect(revoked.mock.calls.flat()).toEqual(urls);
});
