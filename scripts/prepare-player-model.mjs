import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';

const target = new URL('../.tmp/web-public/player-model/', import.meta.url);
const runtime = new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function prepareDownload(name, source, expectedSha256) {
  const file = new URL(name, target);
  const existing = await readFile(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing && sha256(existing) === expectedSha256) return;
  const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Could not download ${name} (${response.status})`);
  const data = Buffer.from(await response.arrayBuffer());
  if (sha256(data) !== expectedSha256) throw new Error(`${name} did not match its expected SHA-256`);
  const temporary = new URL(`${name}.${process.pid}.part`, target);
  try {
    await writeFile(temporary, data);
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

await mkdir(target, { recursive: true });
await Promise.all([
  prepareDownload('efficientdet_lite0_int8.tflite',
    'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
    '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb'),
  prepareDownload('LICENSE.txt', 'https://raw.githubusercontent.com/google-ai-edge/mediapipe/v1.2.3/LICENSE',
    '8707eef0533987efc5b155d64761eeb6e20793f50b9bd1a68dad1cf4719d0ed8'),
]);

if (!process.argv.includes('--model-only')) {
  for (const asset of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) {
    await copyFile(new URL(asset, runtime), new URL(asset, target));
  }
}
