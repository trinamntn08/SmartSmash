import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { sourceFrameId } from '../../src/measurement/timing';
import type { ClockEvidence, SideOnCapture } from '../../src/measurement/flight-capture';

async function adapter() {
  expect(existsSync('src/measurement/flight-capture.ts'), 'side-on qualification adapter').toBe(true);
  return import('../../src/measurement/flight-capture');
}

function trial(fps: 120 | 240 = 120): SideOnCapture {
  const clip = { sourceSha256: 'a'.repeat(64), trackId: 7 };
  const id = (n: number) => sourceFrameId(clip, n);
  const samples = Array.from({ length: fps + 1 }, (_, ordinal) => ({
    ordinal, ptsTicks: ordinal, dtsTicks: ordinal, presentationUs: Math.round(ordinal * 1e6 / 30),
    durationTicks: 1, sync: ordinal === 0, exposure: 'distinct' as const,
  }));
  const clock: ClockEvidence = {
    kind: 'hardware-exposures', fps, readoutUs: 40, exposureUs: 50, clockToleranceUs: 2,
    map: { schemaVersion: 1, clip, route: 'qualified', epoch: 'sensor',
      segments: [{ id: 'one', firstOrdinal: 0, lastOrdinal: fps, ptsOriginTicks: 0, captureOriginUs: 0,
        rateNumerator: 30, rateDenominator: fps, tolerancePpm: 10, evidenceId: 'clock-trial' }] },
    exposures: samples.map(({ ordinal }) => ({ ordinal, sequence: ordinal, sensorUs: Math.round(ordinal * 1e6 / fps) })),
  };
  const landmarksPx = [{ x: 30, y: 30 }, { x: 990, y: 710 }];
  const first = 5;
  return {
    source: { clip, samples, timeBase: { numerator: 1, denominator: 30 }, width: 1200, height: 720 },
    clock,
    target: { sourceSha256: clip.sourceSha256, id: 'practice', revision: 1, targetFrameId: id(1), framingId: 'a',
      cornersPx: [{ x: 100, y: 600 }, { x: 1100, y: 600 }, { x: 1100, y: 100 }, { x: 100, y: 100 }],
      cornersM: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }],
      checkLength: { endpointsPx: [{ x: 200, y: 250 }, { x: 700, y: 250 }], lengthM: 2, toleranceM: .002 },
      landmarksPx, cornerRadiusPx: [1,1,1,1], relativeScaleTolerance: { x: .001, y: .001 } },
    framing: { framingId: 'a', nearShotPx: landmarksPx, endPx: landmarksPx },
    lane: { distanceM: 9, maxDeviationM: .05, evidenceId: 'surveyed-lane', straight: true },
    impact: { beforeFrameId: id(first - 1), afterFrameId: id(first), evidence: 'departure', rowsPx: [350,350] },
    flightEndPresentationUs: 950000,
    // At 250 px/m a 48 m/s cork travels exactly 100 px per 120 Hz exposure.
    crops: Array.from({ length: fps / 15 }, (_, j) => {
      const luma = new Uint8Array(31 * 31);
      for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
        if (x*x + y*y <= 10) luma[(15+y)*31+15+x] = 235;
      }
      return { frameId: id(first + j), x: 175 + j * 12000 / fps, y: 335, width: 31, height: 31, luma };
    }),
  };
}

it.each([120, 240] as const)('checks a %i Hz hardware timeline, detects the cork and uses the existing 15–45 ms gate', async fps => {
  const { measureSideOnCapture } = await adapter();
  const result = measureSideOnCapture(trial(fps));
  if (!result.ok) throw Error(result.issue.message);
  expect(result.value.measurement.nominalKmh).toBeCloseTo(172.8, 1);
  expect(result.value.measurement.depth).toBe('bounded');
  expect(result.value.measurement.uncertainty.alternatePlanes).toHaveLength(2);
  expect(result.value.measurement.supportingFrameIds.length).toBeGreaterThanOrEqual(4);
  expect(result.value.window.endUs).toBe(950000);
});

it('requires per-exposure hardware evidence bound to the exact source and rejects gaps and edits', async () => {
  const { verifyCaptureClock } = await adapter();
  const { source, clock } = trial();
  expect(verifyCaptureClock(source, undefined).ok).toBe(false);
  expect(verifyCaptureClock({ ...source, clip: { ...source.clip, trackId: 3 } }, clock).ok).toBe(false);
  expect(verifyCaptureClock(source, { ...clock, map: { ...clock.map, route: 'synthetic' } }).ok).toBe(false);
  expect(verifyCaptureClock(source, { ...clock, exposures: clock.exposures.slice(1) }).ok).toBe(false);
  expect(verifyCaptureClock(source, { ...clock, exposures: clock.exposures.map((s, i) =>
    i === 4 ? { ...s, sensorUs: s.sensorUs + 500 } : s) }).ok).toBe(false);
  expect(verifyCaptureClock(source, { ...clock, exposures: clock.exposures.map((s, i) =>
    i === 7 ? { ...s, sequence: 6 } : s) }).ok).toBe(false);
  expect(verifyCaptureClock({ ...source, samples: source.samples.map((s, i) =>
    i === 9 ? { ...s, exposure: 'duplicate' } : s) }, clock).ok).toBe(false);
});

it('declines blurred, ambiguous, missing or misidentified cork evidence and unstable setup', async () => {
  const { measureSideOnCapture } = await adapter();
  const fixture = trial();
  const { lane, crops, target, impact } = fixture;
  for (const input of [
    { ...fixture, lane: { ...lane, straight: false } },
    { ...fixture, lane: { ...lane, maxDeviationM: Infinity } },
    { ...fixture, impact: { ...impact, evidence: 'ambiguous' as const } },
    { ...fixture, target: { ...target, targetFrameId: 'edited' } },
    { ...fixture, crops: crops.filter((_, i) => i !== 4) },
    { ...fixture, crops: crops.map(c => ({ ...c, luma: new Uint8Array(c.luma.length) })) },
    { ...fixture, crops: crops.map(c => ({ ...c, luma: c.luma.map((b, i) => Math.abs(i%31 - 15) < 11 && Math.abs(Math.floor(i/31)-15) < 4 ? 235 : b) })) },
    { ...fixture, crops: crops.map(c => ({ ...c, luma: c.luma.map((b, i) => (i%31-6)**2 + (Math.floor(i/31)-6)**2 <= 10 ? 235 : b) })) },
  ]) expect(measureSideOnCapture(input).ok).toBe(false);
});

it('rejects missing or non-numeric impact rows before computing readout offsets', async () => {
  const { measureSideOnCapture } = await adapter();
  const fixture = trial();
  for (const rows of [[null, 350], [350, null], [false, 350], [350, '350'], [350, 720], [-1, 350], '00']) {
    const rowsPx = rows as unknown as SideOnCapture['impact']['rowsPx'];
    expect.soft(measureSideOnCapture({ ...fixture, impact: { ...fixture.impact, rowsPx } }))
      .toMatchObject({ ok: false, issue: { code: 'impact-ambiguous' } });
  }
});

it('offers a local, non-qualifying acquisition template', () => {
  expect(existsSync('scripts/verify-flight-capture.mjs')).toBe(true);
  expect(execFileSync(process.execPath, ['scripts/verify-flight-capture.mjs', '--help'], { encoding: 'utf8' }))
    .toContain('--evidence');
});

it('declines apparent timing, lane and target matches outside the supported side-on setup', async () => {
  const { measureSideOnCapture } = await adapter();
  const fixture = trial();
  expect.soft(measureSideOnCapture({ ...fixture, lane: { ...fixture.lane, straight: 1 as unknown as boolean } }).ok).toBe(false);
  expect.soft(measureSideOnCapture({ ...fixture, target: { ...fixture.target, id: '' } }).ok).toBe(false);
  expect.soft(measureSideOnCapture({ ...fixture, impact: { ...fixture.impact, rowsPx: [NaN, 350] } }).ok).toBe(false);
  expect.soft(measureSideOnCapture({ ...fixture, target: { ...fixture.target, cornersM: [
    {x: 0, y: 0}, {x: 4, y: 0}, {x: 4, y: 5}, {x: 0, y: 5},
  ] } }).ok).toBe(false);
});
