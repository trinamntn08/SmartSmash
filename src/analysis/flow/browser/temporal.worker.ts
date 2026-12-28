import type { InferenceSession } from 'onnxruntime-web';
import { hardwareAdapter, inputHeight, inputWidth, peak, temporalInput, type TemporalModel } from './temporal-model';

const checksums = {
  'tracknet-v3': 'c0a4248e4626cb14c90375d8304d710caff0ef039590db9e3f515908fb19c513',
  wasb: '825bfc321eac9792d0e2302976c1b2d02997723a831913a68938b49974508515',
};
const base = new URL('/__smartsmash/temporal/', self.location.href).href;
let session: InferenceSession | undefined;
let ort: typeof import('onnxruntime-web');
let backend = 'wasm';
async function open(model:TemporalModel, cpu:boolean) {
  const response = await fetch(base + model, {redirect:'error',mode:'same-origin'});
  if (!response.ok || response.headers.get('content-type') !== 'application/octet-stream') {
    throw new Error('Run scripts/rd/prepare-temporal.py ' + (model==='wasb' ? 'wasb' : 'tracknet') + ' and reopen SmartFlow.');
  }
  const bytes = await response.arrayBuffer();
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if (sha !== checksums[model]) throw new Error('The local ' + model + ' model failed its checksum. Recreate it with the pinned tools.');
  const gpu = await hardwareAdapter(cpu, () => (navigator as unknown as {
    gpu:{requestAdapter:Parameters<typeof hardwareAdapter>[1]}
  }).gpu.requestAdapter());
  const bundle = gpu ? 'ort.webgpu.bundle.min.mjs' : 'ort.wasm.bundle.min.mjs';
  ort = await import(/* @vite-ignore */ base + bundle);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = {wasm:base + (gpu ? 'ort-wasm-simd-threaded.asyncify.wasm' : 'ort-wasm-simd-threaded.wasm')};
  const create = (provider:string) => ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders:[provider] });
  if (gpu) {
    try {
      session = await create('webgpu');
      backend = 'webgpu';
      return;
    } catch { /* Adapter unavailable. Use the same weights on CPU. */ }
  }
  session = await create('wasm');
}

self.onmessage = async ({ data }:MessageEvent<{model:TemporalModel; cpu:boolean; frames:Uint8ClampedArray[]}>) => {
  const {model, cpu, frames} = data;
  try {
    if (!session) await open(model,cpu);
    if (!session) throw new Error('Could not initialize ' + model);
    const pixels = inputWidth*inputHeight;
    const input = temporalInput(model,frames);
    const feeds = new ort.Tensor('float32',input,[1,input.length/pixels,inputHeight,inputWidth]);
    const output = (await session.run({[session.inputNames[0]]:feeds}))[session.outputNames[0]];
    try {
      const values = output.data;
      if (!(values instanceof Float32Array) || values.length !== pixels*frames.length) throw new Error('Unexpected heatmap dimensions.');
      self.postMessage({peaks:frames.map((_,i)=>peak(values,i*pixels,pixels)),backend,modelSha256:checksums[model]});
    } finally { output.dispose(); feeds.dispose(); }
  } catch (e) {
    self.postMessage({error: e instanceof Error ? e.message : 'Temporal detection failed.'});
  }
};
