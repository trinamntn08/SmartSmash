import { expect, it } from 'vitest';
import { cropRegion, toSourcePoint, temporalInput, peak, windows, hardwareAdapter } from '../../src/analysis/flow/browser/temporal-model';

it('avoids software GPU simulation, forced CPU and unavailable adapters', async () => {
  expect(await hardwareAdapter(true, async () => ({}))).toBe(false);
  expect(await hardwareAdapter(false, async () => null)).toBe(false);
  expect(await hardwareAdapter(false, async () => { throw new Error('device lost'); })).toBe(false);
  expect(await hardwareAdapter(false, async () => ({info:{isFallbackAdapter:true}}))).toBe(false);
  expect(await hardwareAdapter(false, async () => ({info:{isFallbackAdapter:false}}))).toBe(true);
});

it('maps heatmap centers back to their oriented crop and rejects padding', () => {
  const box = cropRegion(1000, 500, [], false, true);
  expect(toSourcePoint(box, 256, 144)).toEqual({ x:500, y:250 });
  expect(toSourcePoint(box, 256, 0)).toBeNull();
  const court = cropRegion(1000, 500, [{x:300,y:150},{x:700,y:480}],true,false);
  expect(court.left).toBeGreaterThan(0);
  expect(court.top).toBeLessThan(150);
  expect(toSourcePoint(court,256,144)?.x).toBeCloseTo(500);
});

it('packs RGB channels, median background, zero padding and normalized WASB input', () => {
  const rgb = Uint8ClampedArray.of(255, 0, 127, 255);
  const mid = Uint8ClampedArray.of(0, 255, 0, 255);
  const track = temporalInput('tracknet-v3', [rgb,mid,mid,rgb,mid,mid,mid,rgb]);
  expect(Array.from(track.slice(0,5))).toEqual([0,1,0,1,0]);
  expect(track.length).toBe(32);
  expect(track.slice(27).every(v=>v === 0)).toBe(true);
  const wasb = temporalInput('wasb',[rgb,rgb,rgb]);
  expect(wasb.length).toBe(9);
  expect(wasb[0]).toBeCloseTo((1-0.485)/0.229);
  expect(peak(Float32Array.of(0,0.65,0),0,3)?.index).toBe(1);
  expect(() => peak(Float32Array.of(NaN),0,1)).toThrow();
});

it('retains the real last frame and publishes each observation once for overlapping windows', () => {
  for (const n of [1,3,7,8,11,21]) for (const overlap of [0,2,7]) {
    const plan = windows(n,8,overlap);
    expect(plan.flatMap(w => w.keep.map(i=>i+w.start))).toEqual(Array.from({length:n},(_,i)=>i));
    expect(plan.every(w=>w.start>=0 && w.start<n)).toBe(true);
  }
});
