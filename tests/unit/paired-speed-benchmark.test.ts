import { expect, it } from 'vitest';
import { METRIC_VERSION } from '../../src/measurement/contracts';
import { benchmarkPairedSpeed } from '../../scripts/paired-speed-benchmark';

const sourceSha256 = 'f'.repeat(64);
const setup = { schemaVersion: 1, metricVersion: METRIC_VERSION, recordingSetup: 'generated test setup' };
const reference = { kmh: 200, uncertaintyKmh: 3 };
const estimate = { sourceSha256, metricVersion: METRIC_VERSION, nominalKmh: 210, lowerKmh: 195, upperKmh: 224 };
const attempt = { sourceSha256, session: 'A', impactPresentationUs: 1_000_000, reference, estimate };
const invalid = { ...attempt, impactPresentationUs: 3_000_000, controlReason: 'Unknown retime', reference: null };

it('keeps abstentions in the coverage denominator and counts false measurements on invalid controls', () => {
  const result = benchmarkPairedSpeed({ ...setup, attempts: [
    attempt, { ...attempt, impactPresentationUs: 2_000_000, estimate: null }, invalid,
  ] }, METRIC_VERSION);
  expect(result).toMatchObject({
    eligibleAttempts: 2, measured: 1, measuredFraction: 0.5, invalidControls: 1, falseMeasurements: 1,
    meanAbsoluteErrorKmh: 10, signedBiasPercent: 5, medianAbsoluteErrorPercent: 5, p90AbsoluteErrorPercent: 5,
    referenceContainment: 1, referenceUncertaintyOverlap: 1, passesPilotThresholds: false,
  });
});

it('checks the proposed coverage, accuracy and uncertainty gates for one setup', () => {
  const attempts = Array.from({ length: 50 }, (_, index) => ({
    ...attempt, session: index < 25 ? 'A' : 'B', impactPresentationUs: index * 50_000,
    estimate: index < 40 ? estimate : null,
  }));
  const control = { ...invalid, estimate: null };
  const result = benchmarkPairedSpeed({ ...setup, attempts: [...attempts, control] }, METRIC_VERSION);
  expect(result).toMatchObject({ measuredFraction: 0.8, sessions: 2, passesPilotThresholds: true });
  const wide = { ...attempts[0], estimate: { ...estimate, upperKmh: 250 } };
  expect(benchmarkPairedSpeed({ ...setup, attempts: [wide, ...attempts.slice(1), control] }, METRIC_VERSION))
    .toMatchObject({ passesPilotThresholds: false, bandsWiderThanTarget: 1, gates: { uncertainty: false } });
});

it('rejects mismatched source and metric versions and duplicate shots', () => {
  expect(() => benchmarkPairedSpeed({ ...setup, attempts: [attempt, attempt] }, METRIC_VERSION))
    .toThrow('duplicates');
  expect(() => benchmarkPairedSpeed({ ...setup, attempts: [{
    ...attempt, estimate: { ...estimate, sourceSha256: 'e'.repeat(64) },
  }] }, METRIC_VERSION)).toThrow('same source');
  expect(() => benchmarkPairedSpeed({ ...setup, attempts: [{
    ...attempt, estimate: { ...estimate, metricVersion: 'peak-impact' },
  }] }, METRIC_VERSION)).toThrow('metric version');
});
