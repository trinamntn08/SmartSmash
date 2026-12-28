import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { METRIC_VERSION } from '../../src/measurement/contracts';

const setup = { schemaVersion: 1, recordingSetup: 'test rig', metricVersion: METRIC_VERSION };
const attempt = (letter: string, n: number, ref: number, measured: number | null, radius = 1) => ({
  sourceSha256: letter.repeat(64), impactPresentationUs: n * 100000, session: letter,
  reference: { kmh: ref, uncertaintyKmh: radius },
  estimate: measured === null ? null : {
    sourceSha256: letter.repeat(64), metricVersion: METRIC_VERSION, nominalKmh: measured,
    calibrationId: 'target', calibrationRevision: 1, depth: 'bounded',
    lowerKmh: measured - 1, upperKmh: measured + 1,
  },
});

it('requires explicit compatible calibration and bounded depth even when speed gates pass', async () => {
  const { benchmarkFlightRankings } = await import('../../scripts/flight-ranking');
  const attempts = [
    ...Array.from({ length: 25 }, (_, i) => attempt('a', i, i ? 180 : 200, i ? 180 : 200)),
    ...Array.from({ length: 25 }, (_, i) => attempt('b', i, 180, 180)),
  ];
  const control = { ...attempt('c', 1, 180, null), reference: null, controlReason: 'blur' };
  expect(benchmarkFlightRankings({ ...setup, attempts: [...attempts, control] })).toMatchObject({
    correctWinners: 1, bothUnresolved: 1, passesRankingPilot: true,
  });
  for (const fields of [
    { calibrationId: undefined, calibrationRevision: undefined, depth: undefined },
    { calibrationId: undefined }, { calibrationId: ' ' }, { calibrationId: 1 },
    { calibrationRevision: undefined }, { calibrationRevision: 1.5 }, { calibrationRevision: -1 },
    { depth: undefined },
  ]) {
    const invalid = attempts.map(row => ({ ...row, estimate: { ...row.estimate, ...fields } }));
    expect.soft(benchmarkFlightRankings({ ...setup, attempts: [...invalid, control] })).toMatchObject({
      incompatible: 2, completeComparisons: 0, passesRankingPilot: false,
    });
  }
});

it('counts correct leaders, false confidence, ties, uncertainty and unavailable comparisons separately', async () => {
  expect(existsSync('scripts/flight-ranking.ts')).toBe(true);
  const { benchmarkFlightRankings } = await import('../../scripts/flight-ranking');
  const data = { ...setup, attempts: [
    attempt('a', 1, 200, 202), attempt('a', 2, 180, 174),
    attempt('b', 1, 200, 180), attempt('b', 2, 175, 207),
    attempt('c', 1, 200, 212), attempt('c', 2, 194, 180),
    attempt('d', 1, 200, 198, 10), attempt('d', 2, 180, 198, 10),
    attempt('e', 1, 200, 198), attempt('e', 2, 220, null), attempt('e', 3, 170, 175),
    attempt('f', 1, 180, 183),
  ] };
  const result = benchmarkFlightRankings(data);
  expect(result).toMatchObject({
    completeComparisons: 4, missingCoverage: 1, tooFewShots: 1, correctWinners: 1,
    falseConfidentWinners: 2, resolvedAgainstAmbiguous: 1, bothUnresolved: 1,
    winnerAgreementAmongCalls: 1 / 3, passesRankingPilot: false,
  });
  const a = attempt('a', 1, 200, 202), b = attempt('a', 2, 180, 175);
  expect(() => benchmarkFlightRankings({ ...setup, attempts: [a, a] })).toThrow(/duplicates/);
  expect(() => benchmarkFlightRankings({ ...setup, attempts: [
    a, { ...b, estimate: { ...b.estimate, metricVersion: 'wrong' } },
  ] })).toThrow(/metric/);
  expect(benchmarkFlightRankings({ ...setup, attempts: [
    { ...a, estimate: { ...a.estimate, calibrationId: 'old' } },
    { ...b, estimate: { ...b.estimate, calibrationId: 'new' } },
  ] })).toMatchObject({ incompatible: 1, completeComparisons: 0, passesRankingPilot: false });
  expect(benchmarkFlightRankings({ ...setup, attempts: [
    { ...a, estimate: { ...a.estimate, depth: 'unbounded' } },
    { ...b, estimate: { ...b.estimate, depth: 'unbounded' } },
  ] })).toMatchObject({ incompatible: 1, completeComparisons: 0, passesRankingPilot: false });
});

it('runs all four registered fit algorithms against synthetic projections without release claims', () => {
  expect(existsSync('scripts/benchmark-flight.mjs')).toBe(true);
  const report = JSON.parse(execFileSync(process.execPath, ['scripts/benchmark-flight.mjs', '--synthetic'], { encoding: 'utf8' }));
  expect(report.source).toBe('synthetic');
  expect(Object.keys(report.models).sort()).toEqual(['drag', 'gravity', 'net-plane', 'planar']);
  for (const model of Object.values(report.models) as { attempts: number; fitted: number; rejected: number }[]) {
    expect(model.fitted + model.rejected).toBe(model.attempts);
  }
  expect(report.models.drag.fitted).toBeGreaterThan(0);
  expect(report.models['net-plane'].fitted).toBeGreaterThan(0);
  expect(report.models['net-plane'].unsupportedCrossingsAccepted).toBe(0);
  expect(report.sharedDragAndNet.count).toBeGreaterThan(0);
  expect(report.sharedDragAndNet.drag.count).toBe(report.sharedDragAndNet.netPlane.count);
}, 30_000);
