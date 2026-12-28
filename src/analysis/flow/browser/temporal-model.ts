import type { Point } from '../../badminton';

export type TemporalModel = 'tracknet-v3' | 'wasb';
export const inputWidth = 512;
export const inputHeight = 288;

interface Adapter { isFallbackAdapter?:boolean; info?:{isFallbackAdapter?:boolean; device?:string; description?:string} }
export async function hardwareAdapter(cpu:boolean, request:()=>Promise<Adapter|null>) {
  if (cpu) return false;
  try {
    const adapter = await request();
    return !!adapter && !adapter.isFallbackAdapter && !adapter.info?.isFallbackAdapter
      && !/swiftshader|llvmpipe/i.test([adapter.info?.device, adapter.info?.description].join(' '));
  } catch { return false; }
}

export function cropRegion(width: number, height: number, corners: readonly Point[], crop: boolean, pad: boolean) {
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  const clip = crop && corners.length > 0;
  const left = clip ? Math.max(0, Math.min(...xs) - width * .06) : 0;
  const right = clip ? Math.min(width, Math.max(...xs) + width * .06) : width;
  const top = clip ? Math.max(0, Math.min(...ys) - height * .32) : 0;
  const bottom = clip ? Math.min(height, Math.max(...ys) + height * .05) : height;
  const w = right - left, h = bottom - top;
  if (w <= 0 || h <= 0) throw new Error('Temporal model crop is outside the recording.');
  const scale = Math.min(inputWidth / w, inputHeight / h);
  const dx = pad ? (inputWidth - scale * w) / 2 : 0;
  const dy = pad ? (inputHeight - scale * h) / 2 : 0;
  return { left, top, w, h, dx, dy, dw: inputWidth - 2 * dx, dh: inputHeight - 2 * dy };
}

export function toSourcePoint(region: ReturnType<typeof cropRegion>, x: number, y: number) {
  const { left, top, w, h, dx, dy, dw, dh } = region;
  if (x < dx || y < dy || x >= dx + dw || y >= dy + dh) return null;
  return { x: left + (x-dx)*w/dw, y: top + (y-dy)*h/dh };
}

/** Emit each output once. Keep the more central prediction where adjacent windows overlap. */
export function windows(length: number, size: number, overlap: number) {
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) throw new Error('Invalid temporal window overlap.');
  const plan: {start:number; keep:number[]}[] = [];
  for (let start=0; start<length; start+=size-overlap) {
    const end = Math.min(length, start+size);
    const keep = [];
    for (let i=start ? Math.floor(overlap/2) : 0; i<end-start-(end===length ? 0 : Math.ceil(overlap/2)); i++) keep.push(i);
    plan.push({start,keep});
    if (end === length) break;
  }
  return plan;
}

export function temporalInput(model: TemporalModel, frames: readonly Uint8ClampedArray[]) {
  const track = model === 'tracknet-v3';
  const n = track ? 8 : 3;
  if (frames.length !== n || frames.some(f => f.length !== frames[0].length || f.length % 4)) throw new Error('Invalid RGB sequence.');
  const pixels = frames[0].length / 4;
  const tensor = new Float32Array((track ? 32 : 9) * pixels);
  const median = new Uint8Array(n);
  const means = [.485,.456,.406], std = [.229,.224,.225];
  for (let c=0; c<3; c++) {
    for (let p=0; p<pixels; p++) {
      for (let t=0; t<n; t++) {
        const value = frames[t][p*4+c];
        if (track) median[t] = value;
        tensor[((track ? 3 : 0) + t*3+c)*pixels+p] = track ? value/255 : (value/255-means[c])/std[c];
      }
      if (track) {
        median.sort();
        tensor[c*pixels+p] = (median[3]+median[4])/510;
      }
    }
  }
  return tensor;
}

export function peak(values: Float32Array, start: number, length: number) {
  let index = 0, confidence = -Infinity;
  for (let i=0; i<length; i++) {
    const v = values[start+i];
    if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error('Invalid temporal model output.');
    if (v>confidence) { index = i; confidence = v; }
  }
  return { index, confidence };
}
