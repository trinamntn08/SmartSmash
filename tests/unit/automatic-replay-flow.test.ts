import { beforeEach, expect, it, vi } from 'vitest';
import type { PresentationReviewMedia } from '../../src/media/contracts';
import { detectCourt, type AutomaticCourtResult } from '../../src/analysis/court/detect-court';
import { trackPlayers, type AutomaticPlayersResult } from '../../src/analysis/players/track-players';
import type { ActivePlayAnalysis } from '../../src/analysis/rally/active-play';
import { analyzeActivePlay } from '../../src/analysis/rally/analyze-active-play';
import { startAutomaticReplay, type AutomaticReplayUpdate } from '../../src/analysis/flow/browser/automatic';

vi.mock('../../src/analysis/court/detect-court', () => ({ detectCourt: vi.fn() }));
vi.mock('../../src/analysis/players/track-players', () => ({ trackPlayers: vi.fn() }));
vi.mock('../../src/analysis/rally/analyze-active-play', () => ({ analyzeActivePlay: vi.fn() }));

const recording = new File([], 'test.mp4', { type: 'video/mp4' });
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const media: PresentationReviewMedia = {
  timeline: 'presentation', recording, label: recording.name, byteLength: recording.size,
  codec: 'avc1.42001f', framingId: 'test-framing', playbackOffsetUs: 0,
  geometry: { width: 64, height: 48, toOriented: identity, toCoded: identity },
  index: { clip: { sourceSha256: '1'.repeat(64), trackId: 1 }, timeBase: { numerator: 1, denominator: 30 }, frames: [] },
  readFrame: vi.fn(), dispose: vi.fn(),
};
const court: AutomaticCourtResult = {
  status: 'detected', corners: [{ x: 5, y: 40 }, { x: 60, y: 40 }, { x: 53, y: 20 }, { x: 12, y: 20 }], lines: [], netY: 6.9,
};
const players: AutomaticPlayersResult = { status: 'tracked', startUs: 0, endUs: 100_000, tracks: { toSource: identity, tracks: [] } };
const interim: ActivePlayAnalysis = {
  schemaVersion: 1, complete: false, reviewedThroughUs: 10_000, intervals: [], gaps: [], timeBasis: 'presentation-assumed-real-time',
  contacts: { complete: false, qualification: 'development', events: [], partialFromUs: null, reviewedThroughUs: 10_000 },
};
const finished: ActivePlayAnalysis = { ...interim, complete: true, reviewedThroughUs: 100_000 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(detectCourt).mockResolvedValue(court);
});

it('runs both legacy workers concurrently and forwards their original progressive results', async () => {
  const playerGate = Promise.withResolvers<void>();
  const playGate = Promise.withResolvers<void>();
  const progress = { fraction: 0.4, preview: players };
  vi.mocked(trackPlayers).mockImplementation(async (_media, _court, publish) => {
    publish(progress);
    await playerGate.promise;
    return players;
  });
  vi.mocked(analyzeActivePlay).mockImplementation(async (_media, _court, publish) => {
    publish(interim);
    await playGate.promise;
    publish(finished);
  });

  const updates: AutomaticReplayUpdate[] = [];
  const replay = startAutomaticReplay(media, (update) => updates.push(update), new AbortController().signal);
  try {
    await vi.waitFor(() => expect(updates).toContainEqual({ kind: 'players-progress', progress }));
    await vi.waitFor(() => expect(updates).toContainEqual({ kind: 'active-play', analysis: interim }));
    expect(updates[0]).toEqual({ kind: 'court', result: court });
    expect(trackPlayers).toHaveBeenCalledWith(media, court, expect.any(Function), expect.any(AbortSignal), undefined);
    expect(analyzeActivePlay).toHaveBeenCalledWith(media, court, expect.any(Function), expect.any(AbortSignal), undefined);
    playGate.resolve();
    await vi.waitFor(() => expect(updates).toContainEqual({ kind: 'active-play', analysis: finished }));
    expect(updates.some(({ kind }) => kind === 'players')).toBe(false);
  } finally {
    playGate.resolve();
    playerGate.resolve();
    await replay;
  }
  expect(updates.at(-1)).toEqual({ kind: 'players', result: players });
  vi.mocked(trackPlayers).mock.calls[0][2]({ fraction: 1 });
  expect(updates.at(-1)).toEqual({ kind: 'players', result: players });
});

it('stops at an unavailable court and reports isolation of a worker failure', async () => {
  const unavailable = { status: 'unavailable', reason: 'ambiguous-court' } as const;
  vi.mocked(detectCourt).mockResolvedValueOnce(unavailable);
  const publish = vi.fn<(update: AutomaticReplayUpdate) => void>();
  const { signal } = new AbortController();
  await startAutomaticReplay(media, publish, signal);
  expect(publish.mock.calls).toEqual([[{ kind: 'court', result: unavailable }]]);
  expect(trackPlayers).not.toHaveBeenCalled();
  expect(analyzeActivePlay).not.toHaveBeenCalled();

  publish.mockClear();
  vi.mocked(trackPlayers).mockRejectedValue(new Error('worker failed'));
  vi.mocked(analyzeActivePlay).mockImplementation(async (_media, _court, update) => { update(finished); });
  await startAutomaticReplay(media, publish, signal);
  expect(publish).toHaveBeenCalledTimes(3);
  expect(publish).toHaveBeenCalledWith({ kind: 'players-error' });
  expect(publish).toHaveBeenCalledWith({ kind: 'active-play', analysis: finished });
});

it('aborts both workers and ignores pending results on recording replacement', async () => {
  const gate = Promise.withResolvers<void>();
  vi.mocked(trackPlayers).mockImplementation(async (_media, _court, publish) => {
    await gate.promise;
    publish({ fraction: 1 });
    return players;
  });
  vi.mocked(analyzeActivePlay).mockImplementation(async (_media, _court, publish) => {
    await gate.promise;
    publish(finished);
  });
  const controller = new AbortController();
  const publish = vi.fn<(update: AutomaticReplayUpdate) => void>();
  const replay = startAutomaticReplay(media, publish, controller.signal);
  try {
    await vi.waitFor(() => expect(trackPlayers).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(analyzeActivePlay).toHaveBeenCalledOnce());
  } finally {
    controller.abort();
    gate.resolve();
    await replay;
  }
  expect(vi.mocked(trackPlayers).mock.calls[0][3].aborted).toBe(true);
  expect(vi.mocked(analyzeActivePlay).mock.calls[0][3].aborted).toBe(true);
  expect(publish.mock.calls).toEqual([[{ kind: 'court', result: court }]]);
});
