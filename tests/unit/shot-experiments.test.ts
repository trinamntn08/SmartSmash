import { expect, it, vi } from 'vitest';
import type {
  ActivePlayAnalysis, ContactEvent, DetectedCourt, FlowSource, IndexedFrame, ShuttleTrackSample, TrackResult,
} from '../../src/analysis/badminton/ports';
import type { BadmintonStageHost } from '../../src/analysis/badminton/host';
import { createStageRegistry } from '../../src/analysis/badminton/stages';

const source: FlowSource = {
  width: 960, height: 540, trackId: 1, sourceSha256: 'a'.repeat(64), framingId: 'fixed', codec: 'avc1',
  playbackOffsetUs: 0, byteLength: 900, timeBase: { numerator: 1, denominator: 1_000_000 },
};
const frames: IndexedFrame[] = Array.from({ length: 250 }, (_, ordinal) => ({
  id: 'f' + ordinal, ordinal, ptsTicks: ordinal, dtsTicks: ordinal, durationTicks: 1,
  presentationUs: ordinal * 8_000, sync: ordinal % 60 === 0, exposure: 'uncertain', captureUs: null, segmentId: null, issues: [],
}));
const context = { source, frames, signal: new AbortController().signal, onProgress() {} };
const court: DetectedCourt = {
  status: 'detected', corners: [{ x: 0, y: 539 }, { x: 959, y: 539 }, { x: 820, y: 200 }, { x: 100, y: 200 }],
  lines: [], netY: 6.7, net: [{ x: 45, y: 340 }, { x: 45, y: 230 }, { x: 900, y: 230 }, { x: 900, y: 340 }],
};
const players: TrackResult = {
  sourceFrames: [],
  result: { status: 'tracked', startUs: 0, endUs: 1_992_000, tracks: { toSource: null, tracks: [{
    id: 'p', name: 'Test', edges: [], marks: [800_000, 960_000].map((time) => ({
      time, pointM: { x: 2, y: 3 }, pointPx: { x: 200, y: 350 }, headPx: { x: 200, y: 150 },
    })),
  }] } },
};
function flight(dx: number, dy: number, count = 13): ShuttleTrackSample[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i - 4;
    const index = 100 + n * 2;
    const x = n < 0 ? 8 * n : n * dx;
    return {
      frameId: frames[index].id, timeUs: frames[index].presentationUs, offset: { x: i % 2, y: 0 }, cutBefore: false,
      point: { x: 200 + x + i % 2, y: 150 + Math.max(0, n) * dy }, segment: 1,
    };
  });
}
const contact = (index = 100): ContactEvent => ({
  kind: 'return', timeUs: index * 8_000, frameId: 'f' + index, earliestUs: index * 8_000 - 8_000,
  latestUs: index * 8_000 + 8_000, side: 'near', confidence: 'medium', evidence: [],
});
const detectShuttle = vi.fn(async (_court: DetectedCourt, selected: readonly IndexedFrame[]) => ({
  status: 'ok' as const, value: selected.map(({ id, presentationUs }) => ({
    frameId: id, timeUs: presentationUs, offset: { x: 0, y: 0 }, cutBefore: false, candidates: [],
  })),
}));
function stage(contract: string, method: string) {
  const registry = createStageRegistry(() => ({ source, frames, detectShuttle } as unknown as BadmintonStageHost));
  const algorithm = registry.get(contract)?.algorithms.get(method);
  expect(algorithm).toBeDefined();
  return algorithm!;
}

it('detects an observed reversal without audio and preserves unknown side for an uncorroborated strike', async () => {
  const visual = stage('contact.detect', 'visual-turns');
  const samples = flight(-12, 0).map((s, i) => ({ ...s, segment: i > 4 ? 2 : 1 }));
  const result = await visual.run({ flight: samples }, visual.settings({}), context);
  expect(result).toMatchObject({ status: 'ok', value: [{
    frameId: 'f100', timeUs: 800_000, earliestUs: 792_000, latestUs: 808_000, side: null, kind: 'return',
  }] });
  for (const gap of [{ cutBefore: true }, { point: null }, { offset: null }]) {
    const rejected = samples.map((s, i) => i === 4 ? { ...s, ...gap } : s);
    expect(await visual.run({ flight: rejected }, visual.settings({}), context)).toEqual({ status: 'ok', value: [] });
  }
});

it('fuses player, transients and arm cues with observed turns but never promotes a swing alone', async () => {
  const variant = stage('contact.detect', 'cue-fusion');
  const inputs = { flight: flight(-12, 0), court, players, audio: [802_000], cues: [contact()] };
  const result = await variant.run(inputs, variant.settings({}), context);
  expect(result).toMatchObject({ status: 'ok', value: [{ kind: 'return', side: 'near', confidence: 'high' }] });
  for (const noHit of [flight(8, 0), flight(0, 0), []]) {
    expect(await variant.run({ ...inputs, flight: noHit }, variant.settings({}), context)).toEqual({ status: 'ok', value: [] });
  }
  const play: ActivePlayAnalysis = {
    schemaVersion: 1, complete: true, gaps: [], timeBasis: 'presentation-only', reviewedThroughUs: 1_500_000, intervals: [],
  };
  expect(await variant.run({ ...inputs, play }, variant.settings({}), context)).toEqual({ status: 'ok', value: [] });
});

it('rejects distant re-entry as a hit but accepts an immediate reversal across tracker reseeding', async () => {
  const stageImpl = stage('contact.detect', 'visual-turns');
  for (const jump of [0, 400]) {
    const samples = flight(-12, 0).map((s, i) => i <= 4 || !s.point ? s : {
      ...s, segment: 2, point: { x: s.point.x + jump, y: s.point.y },
    });
    const result = await stageImpl.run({ flight: samples }, stageImpl.settings({}), context);
    const classifier = stage('shot.classify', 'trajectory-rules');
    const classified = await classifier.run({ flight: samples, contacts: [contact()] }, classifier.settings({}), context);
    expect(classified).toMatchObject({ status: 'ok', value: [{ kind: jump ? 'unknown' : 'drive' }] });
    expect(result).toMatchObject({ status: 'ok', value: jump ? [] : [{ timeUs: 800_000 }] });
  }
});

it('requires service preparation, arm evidence and an observed moving departure for a possible serve', async () => {
  const variant = stage('contact.detect', 'cue-fusion');
  const samples = Array.from({ length: 65 }, (_, i) => ({
    ...flight(10, -5)[0], frameId: 'f' + (i * 2), timeUs: i * 16_000,
    point: i < 50 ? null : { x: 200 + (i - 50) * 8, y: 244 - (i - 50) * 5 },
    segment: i < 50 ? null : 1,
  }));
  const input = { court, players, cues: [contact()], flight: samples };
  expect(await variant.run(input, variant.settings({}), context)).toMatchObject({
    status: 'ok', value: [{ kind: 'serve', side: 'near', timeUs: 800_000 }],
  });
  expect(await variant.run({ ...input, cues: [] }, variant.settings({}), context)).toEqual({ status: 'ok', value: [] });
  expect(await variant.run({ ...input, flight: samples.slice(40) }, variant.settings({}), context))
    .toEqual({ status: 'ok', value: [] });
});

it('merges source-linked native windows, preserves cadence and rejects stale cues and over-budget runs', async () => {
  const refine = stage('shuttle.refine', 'native-windows');
  const params = refine.settings({ beforeUs: 80_000, afterUs: 240_000 });
  const input = { court, contacts: [contact(100), contact(110)], cues: [contact(105)] };
  detectShuttle.mockClear();
  const result = await refine.run(input, params, context);
  expect(result.status).toBe('ok');
  expect(detectShuttle).toHaveBeenCalledExactlyOnceWith(court, frames.slice(90, 141), 12, context.signal, context.onProgress, true);
  expect(await refine.run({ ...input, cues: [{ timeUs: 800_000, frameId: 'other' }] }, params, context))
    .toMatchObject({ status: 'unsupported-input' });
  expect(await refine.run({ court }, params, context)).toMatchObject({ status: 'insufficient-evidence' });
  expect(await refine.run(input, refine.settings({ maxFrames: 32 }), context)).toMatchObject({ status: 'unsupported-input' });
  await expect(refine.run(input, params, { ...context, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  expect(detectShuttle).toHaveBeenCalledTimes(1);
});

it.each([
  [-20, 15, 'smash'], [-12, 8, 'half-smash'], [-10, 0, 'drive'], [-6, -9, 'clear'], [-2, 3, 'drop'], [-2, 0, 'other'],
] as const)('classifies a supported image departure of %i, %i as %s without claiming measured speed', async (dx, dy, kind) => {
  const classify = stage('shot.classify', 'trajectory-rules');
  const result = await classify.run({ contacts: [contact()], flight: flight(dx, dy) }, classify.settings({}), context);
  expect(result).toMatchObject({ status: 'ok', value: [{ timeUs: 800_000, frameId: 'f100', kind, qualification: 'development' }] });
});

it('preserves serves and abstains when a flight is interrupted before there is enough evidence', async () => {
  const classify = stage('shot.classify', 'trajectory-rules');
  const samples = flight(-20, 15).map((s, i) => i === 6 ? { ...s, cutBefore: true } : s);
  const result = await classify.run({ contacts: [contact(), { ...contact(116), kind: 'serve' }], flight: samples },
    classify.settings({}), context);
  expect(result).toMatchObject({ status: 'ok', value: [{ kind: 'unknown' }, { kind: 'serve' }] });
});
