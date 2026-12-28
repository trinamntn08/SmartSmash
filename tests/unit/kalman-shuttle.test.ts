import { expect, it } from 'vitest';
import type { BadmintonStageHost, FlowSource, ShuttleCandidateSample, ShuttleTrackSample } from '../../src/analysis/badminton';
import { shuttleStages } from '../../src/analysis/badminton/stages/shuttle';

const source: FlowSource = {
  width: 960, height: 540, trackId: 1, sourceSha256: 'a'.repeat(64), framingId: 'fixed', codec: 'avc1',
  playbackOffsetUs: 0, byteLength: 900, timeBase: { numerator: 1, denominator: 1_000_000 },
};

function row(i: number, x: number | null, dx = 0): ShuttleCandidateSample {
  return {
    frameId: String(i), timeUs: Math.round(i * 1_000_000 / 60), offset: { x: dx, y: 0 }, cutBefore: false,
    candidates: x === null ? [] : [{ point: { x: x + dx, y: 80 }, strength: 155 }],
  };
}
const clean = Array.from({ length: 10 }, (_, i) => row(i, 50 + 10 * i, i % 2 ? 3 : 0));

async function track(candidates: readonly ShuttleCandidateSample[], options: Record<string, number> = {}) {
  const stages = shuttleStages(() => ({ source } as BadmintonStageHost));
  const algorithm = stages.find((stage) => stage.id === 'shuttle.track')!.algorithms.get('kalman');
  expect(algorithm).toBeDefined();
  const outcome = await algorithm!.run({ candidates }, algorithm!.settings(options),
    { source, frames: [], signal: new AbortController().signal, onProgress() {} });
  if (outcome.status === 'insufficient-evidence') return [];
  expect(outcome.status).toBe('ok');
  return outcome.status === 'ok' ? outcome.value as readonly ShuttleTrackSample[] : [];
}

it('keeps observations in source coordinates, predicting through a brief miss without inventing evidence', async () => {
  const input = [...clean, row(10, null, 2), row(11, 160, -3), row(12, 176)];
  const output = await track(input);
  expect(output.map((s) => s.point)).toEqual(input.map((s) => s.candidates[0]?.point ?? null));
  expect(output[10].segment).toBeNull();
  expect(output[10].predicted!.x).toBeCloseTo(152, 0);
  expect(output[10].uncertaintyPx).toBeGreaterThan(output[9].uncertaintyPx!);
  expect(output[11].segment).toBe(output[9].segment);
  expect(output[12].filtered!.x).toBeGreaterThan(170);
  expect(output[12].filtered!.x).toBeLessThan(176);
});

it('compares motion, confidence and weighted gating on identical observations', async () => {
  const final = row(10, null);
  const input = [...clean, { ...final, candidates: [
    { point: { x: 150, y: 80 }, strength: 160 },
    { point: { x: 160, y: 80 }, strength: 240 },
    { point: { x: 410, y: 80 }, strength: 255 },
  ] }];
  for (const [confidenceWeight, expected] of [[0, 150], [1, 160], [0.3, 150]]) {
    expect((await track(input, { confidenceWeight })).at(-1)?.point?.x).toBe(expected);
  }
  const tie = { ...final, candidates: [145, 155].map((x) => ({ point: { x, y: 80 }, strength: 180 })) };
  expect((await track([...clean, tie])).at(-1)?.point).toBeNull();
});

it('rejects stationary reflections and starts new tracks after cuts, missing alignment or long occlusion', async () => {
  expect(await track(clean.map((_, i) => row(i, 33)))).toEqual([]);
  const reset = [
    { ...row(10, 150), cutBefore: true },
    { ...row(10, 150), offset: null },
    { ...row(10, 150), timeUs: clean[9].timeUs },
    ...[row(10, null)],
  ];
  for (const pause of reset) {
    const start = pause.candidates.length ? 11 : 30;
    const again = Array.from({ length: 10 }, (_, i) => row(i + start, 190 - i * 7));
    const samples = await track([...clean, pause, ...again]);
    expect(samples[10].point).toBeNull();
    expect(samples[11].segment).toBe(2);
    expect(samples[11].predicted).toBeUndefined();
  }
});

it('restarts on a sustained reversal instead of smoothing through contact', async () => {
  const reverse = Array.from({ length: 10 }, (_, i) => row(i + 10, 126 - i * 14));
  const output = await track([...clean, ...reverse]);
  expect(output[10].predicted).toBeUndefined();
  expect(output[10].segment).toBe(2);
  expect(output[10].point).toEqual({ x: 126, y: 80 });
});

it('cannot seed a trajectory from a stationary reflection followed by a single moving speck', async () => {
  const input = [100, 100, 100, 119].map((x, i) => row(2 * i, x));
  expect(await track(input)).toEqual([]);
});

it('keeps dense low-motion observations even when each shift is below one pixel', async () => {
  const samples = Array.from({ length: 60 }, (_, i) => ({
    ...row(i, 100 + 0.9 * i), timeUs: Math.round(i * 1_000_000 / 240),
  }));
  const observed = await track(samples);
  expect(observed.map((s) => s.point)).toEqual(samples.map((s) => s.candidates[0].point));
});
