import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

const operation = () => import('../../src/analysis/flow/browser/desktop-operation');

const source = { sourceSha256: 'a'.repeat(64), trackId: 1 };
const frame = { id: 'frame-0', presentationUs: 0 };
const ref = { frameId: frame.id, presentationIndex: 0 };
const file = new File([], 'test.mp4');
const dispose = vi.fn();
const sampleFrames = vi.fn(() => [ref]);
const fitCourt = vi.fn(async () => ({ status: 'unavailable', reason: 'ambiguous-court' }));
vi.mock('../../src/media/local-media', () => ({
  openPresentationMedia: async () => ({ ok: true, value: { timeline: 'presentation', dispose } }),
}));
vi.mock('../../src/analysis/flow/browser/services', () => ({
  openBrowserStageHost: () => ({ source, frames: [frame], sampleFrames, sampleCourtFrames: () => [ref], fitCourt, dispose }),
}));

const sample = {
  contract: { id: 'frames.plan', version: 1 }, algorithm: { id: 'court-and-player-samples', version: 1 },
  inputs: { source }, params: {},
};

describe('Windows operation adapter', () => {
  it('passes the supplied stage to the badminton registry with defaults, then releases both hosts', async () => {
    const { runOperation } = await operation();
    dispose.mockClear();
    expect(await runOperation(file, sample, vi.fn())).toEqual({ status: 'ok', value: { court: [ref], players: [ref] } });
    expect(sampleFrames).toHaveBeenCalledWith(166667);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('retains the reason when the ordinary browser stage lacks evidence', async () => {
    const { runOperation } = await operation();
    const request = { contract: { id: 'court.fit', version: 1 }, algorithm: { id: 'active-court-lines', version: 1 },
      inputs: { frames: { court: [ref], players: [] } }, params: {} };
    expect(await runOperation(file, request, vi.fn())).toMatchObject({
      status: 'insufficient-evidence', code: 'ambiguous-court', reason: expect.stringContaining('Several court'),
    });
    expect(fitCourt).toHaveBeenCalledWith([frame], expect.any(AbortSignal));
  });

  it.each([
    [{ contract: { ...sample.contract, version: 2 } }, 'contract'],
    [{ algorithm: { ...sample.algorithm, version: 9 } }, 'algorithm'],
    [{ inputs: {} }, 'source'],
    [{ inputs: Object.create({ source }) }, 'Missing required input source.'],
    [{ inputs: { source: { ...source, sourceSha256: 'z' } } }, 'recording'],
    [{ params: { periodUs: -1 } }, 'periodUs'],
    [{ params: { periodUs: 1.5 } }, 'integer'],
  ] as const)('rejects invalid dispatch %j', async (change, reason) => {
    const { runOperation } = await operation();
    dispose.mockClear();
    await expect(runOperation(file, { ...sample, ...change }, vi.fn())).rejects.toThrow(reason);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('waits for stdin and emits only protocol records on invalid input', () => {
    const worker = spawnSync(process.execPath, ['scripts/rd/desktop-operation.mjs'], {
      input: JSON.stringify({ ...sample, recording: 'https://invalid.example/movie.mp4' }),
      encoding: 'utf8', windowsHide: true,
    });
    const lines = worker.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    expect(lines).toEqual([{ progress: 0.01 }, { status: 'execution-error', reason: expect.stringContaining('local') }]);
    expect(worker.status).toBe(0);
  });
});
