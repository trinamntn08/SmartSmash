import { expect, it } from 'vitest';
import { compareRallyContacts, matchContactTimes, readRallyLabels } from '../../scripts/rally-benchmark';

const sourceSha256 = '0'.repeat(64);
const sample = {
  schemaVersion: 1,
  sourceSha256,
  reviewedRanges: [{ startUs: 0, endUs: 1_000 }, { startUs: 2_000, endUs: 3_000 }],
  rallies: [
    { startUs: 100, endUs: 400, completeness: 'complete', contacts: [
      { timeUs: 100, earliestUs: 90, latestUs: 105, kind: 'serve' },
      { timeUs: 390, earliestUs: 380, latestUs: 400, kind: 'return' },
    ] },
    { startUs: 2_100, endUs: 2_600, completeness: 'partial', contacts: [
      { timeUs: 2_200, earliestUs: 2_190, latestUs: 2_210, kind: 'return' },
    ] },
  ],
};

it('finds the closest one-to-one match after maximizing recall', () => {
  expect(matchContactTimes([100, 300, 900], [20, 120, 176, 950], 80)).toEqual([
    { referenceTimeUs: 100, detectedTimeUs: 120 },
    { referenceTimeUs: 900, detectedTimeUs: 950 },
  ]);
  expect(matchContactTimes([100, 150], [65, 105], 45)).toEqual([
    { referenceTimeUs: 100, detectedTimeUs: 65 },
    { referenceTimeUs: 150, detectedTimeUs: 105 },
  ]);
  expect(matchContactTimes([100], [90, 101], 10)).toEqual([{ referenceTimeUs: 100, detectedTimeUs: 101 }]);
  expect(matchContactTimes([], [100], 10)).toEqual([]);
});

it('validates source identity, ordering and coverage for each contact bracket', () => {
  expect(readRallyLabels(sample, sourceSha256, 3_000)).toEqual(sample);
  expect(() => readRallyLabels(sample, 'f'.repeat(64), 3_000)).toThrow('SHA-256');
  expect(() => readRallyLabels(sample, sourceSha256, 2_999)).toThrow('Reviewed range 2');
  const [first, last] = sample.rallies;
  expect(() => readRallyLabels({ ...sample, rallies: [last, first] }, sourceSha256, 3_000)).toThrow('Rally 2');
  expect(() => readRallyLabels({ ...sample, rallies: [{ ...last, completeness: 'complete' }] }, sourceSha256, 3_000))
    .toThrow('needs a serve');
  expect(() => readRallyLabels({ ...sample, rallies: [{ ...last, contacts: [{ ...last.contacts[0], earliestUs: 1_999 }] }] },
    sourceSha256, 3_000)).toThrow('unreviewed');
});

it('scores contacts in reviewed ranges and attributes a matched early serve to its rally', () => {
  const labels = readRallyLabels(sample, sourceSha256, 3_000);
  const report = compareRallyContacts(labels, [90, 125, 395, 800, 1_500, 2_205, 2_900], { startUs: 0, endUs: 3_000 }, 30);
  expect(report.detectedTimesUs).toEqual([90, 125, 395, 800, 2_205, 2_900]);
  expect(report.metrics).toMatchObject({
    referenceEvents: 3, detectedEvents: 6, matches: 3, precision: 0.5, recall: 1,
    medianSignedErrorUs: 5, medianAbsoluteErrorUs: 5, p90AbsoluteErrorUs: 10,
    clipCountError: 3, absoluteClipCountError: 3, referenceServes: 1, matchedServes: 1, serveRecall: 1,
    completeRallies: 1, exactRallyCountRate: 0, meanAbsoluteRallyCountError: 1,
    reviewedUs: 2_000, deadUs: 1_200, betweenRallyDetections: 2, unreviewedDetections: 1,
  });
  expect(report.rallies).toMatchObject([
    { complete: true, referenceCount: 2, detectedCount: 3, countError: 1 },
    { complete: false, referenceCount: 1, detectedCount: 1, countError: 0 },
  ]);
});

it('keeps an evaluation clipped to one part of a rally out of complete-count scoring', () => {
  const labels = readRallyLabels(sample, sourceSha256, 3_000);
  const report = compareRallyContacts(labels, [100, 390], { startUs: 200, endUs: 450 }, 20);
  expect(report.metrics).toMatchObject({
    referenceEvents: 1, matches: 1, completeRallies: 0, exactRallyCountRate: null, deadUs: 50,
  });
  expect(report.rallies).toMatchObject([{ complete: false, countError: 0 }]);
  expect(() => compareRallyContacts(labels, [], { startUs: 1_500, endUs: 1_600 }, 20)).toThrow('does not intersect');
});

it('counts false hits in reviewed dead time on a recording without a rally', () => {
  const minute = 60_000_000;
  const labels = readRallyLabels({ ...sample, reviewedRanges: [{ startUs: 0, endUs: minute }], rallies: [] },
    sourceSha256, minute);
  const report = compareRallyContacts(labels, [2_000_000, 4_000_000], { startUs: 0, endUs: minute }, 67_000);
  expect(report.metrics).toMatchObject({
    precision: 0, recall: null, matches: 0, deadUs: minute, clipCountError: 2, falseDetectionsPerDeadMinute: 2,
  });
});
