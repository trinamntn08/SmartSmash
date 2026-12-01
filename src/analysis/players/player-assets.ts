export interface PlayerBlobAssets {
  readonly wasmLoaderPath: string;
  readonly wasmBinaryPath: string;
  readonly modelAssetPath: string;
}

export type PlayerAssets = string | PlayerBlobAssets;

export const packagedAppHost = 'appassets.androidplatform.net';

export function playerAssetDirectory() {
  return new URL(`${import.meta.env.BASE_URL}player-model/`, location.href).href;
}

export async function preparePackagedPlayerAssets(signal: AbortSignal) {
  const directory = playerAssetDirectory();
  // Some Android WebViews serve packaged assets to the document but not to a loaded worker.
  const files = await Promise.all([
    'vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm', 'efficientdet_lite0_int8.tflite',
  ].map(async (name) => {
    const response = await fetch(new URL(name, directory), { signal, redirect: 'error' });
    if (!response.ok) throw new Error('The packaged player model assets could not be loaded.');
    return response.blob();
  }));
  signal.throwIfAborted();
  const urls = files.map((file) => URL.createObjectURL(file));
  const [wasmLoaderPath, wasmBinaryPath, modelAssetPath] = urls;
  return {
    assets: { wasmLoaderPath, wasmBinaryPath, modelAssetPath } satisfies PlayerBlobAssets,
    dispose() { for (const url of urls) URL.revokeObjectURL(url); },
  };
}
