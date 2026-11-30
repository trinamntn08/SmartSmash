import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { matchContactTimes } from './rally-benchmark.ts';

const { values: args } = parseArgs({ options: {
  labels: { type: 'string' }, result: { type: 'string' }, 'tolerance-ms': { type: 'string', default: '250' },
} });
const toleranceUs = Number(args['tolerance-ms']) * 1000;
if (!args.labels || !args.result || !Number.isSafeInteger(toleranceUs) || toleranceUs < 0) {
  throw new Error('Use --labels LABELS.json --result smartsmash-rally-intervals.json [--tolerance-ms 250].');
}

const reference = JSON.parse(await readFile(args.labels, 'utf8'));
const result = JSON.parse(await readFile(args.result, 'utf8'));
const analysis = 'analysis' in result ? result.analysis : result;
const ranges = reference.rallies;
if (!Array.isArray(ranges) || ranges.some((rally, i) => {
  const { startUs, endUs, supportedFromUs = startUs, supportedToUs = endUs } = rally;
  return ![supportedFromUs, supportedToUs].every((time) => Number.isSafeInteger(time) && time >= 0)
    || (startUs !== null && startUs !== supportedFromUs) || (endUs !== null && endUs !== supportedToUs)
    || supportedToUs <= supportedFromUs || (i > 0 && supportedFromUs < (ranges[i - 1].supportedToUs ?? ranges[i - 1].endUs));
})) throw new Error('Label rallies in timeline order with non-overlapping integer microseconds. Supply observed bounds for missing events.');
if (reference.sourceSha256 && result.source?.sourceSha256 && reference.sourceSha256 !== result.source.sourceSha256) {
  throw new Error('The labels and rally data identify different recordings.');
}
if (analysis && (analysis.schemaVersion !== 1 || !analysis.complete)) {
  throw new Error('Use a finished active-play export with schemaVersion 1.');
}

const intervals = analysis?.intervals ?? [];
const events = (key) => intervals.flatMap((rally) => rally[key].confidence === 'missing' ? [] : [rally[key].timeUs]);
function compare(key) {
  const expected = ranges.flatMap((rally) => rally[`${key}Us`] ?? []);
  const actual = events(key);
  const matches = matchContactTimes(expected, actual, toleranceUs);
  const errors = matches.map(({ referenceTimeUs, detectedTimeUs }) => Math.abs(detectedTimeUs - referenceTimeUs))
    .sort((a, b) => a - b);
  const count = matches.length;
  return {
    referenceEvents: expected.length, detectedEvents: actual.length, matches: count,
    precision: actual.length ? count / actual.length : null,
    recall: expected.length ? count / expected.length : null,
    medianAbsoluteErrorUs: count ? (errors[Math.floor(count / 2)] + errors[Math.floor((count - 1) / 2)]) / 2 : null,
  };
}

let nextIndex = 0;
const rallyErrors = ranges.map(({ startUs, endUs }) => {
  const match = startUs === null || endUs === null ? -1 : intervals.findIndex((rally, index) =>
    index >= nextIndex && rally.start.confidence !== 'missing' && rally.end.confidence !== 'missing'
    && Math.abs(rally.start.timeUs - startUs) <= toleranceUs && Math.abs(rally.end.timeUs - endUs) <= toleranceUs);
  if (match !== -1) nextIndex = match + 1;
  return { startUs, endUs, durationErrorSeconds: match === -1 ? null : intervals[match].durationSeconds - (endUs - startUs) / 1e6 };
});
const referenceSeconds = ranges.reduce((total, rally) =>
  total + ((rally.supportedToUs ?? rally.endUs) - (rally.supportedFromUs ?? rally.startUs)) / 1e6, 0);
const detectedSeconds = analysis && !analysis.unavailableReason
  ? intervals.reduce((total, rally) => total + rally.durationSeconds, 0) : null;
console.log(JSON.stringify({
  toleranceUs, serve: compare('start'), end: compare('end'), rallyErrors,
  referenceSeconds, detectedSeconds,
  totalErrorSeconds: detectedSeconds === null ? null : detectedSeconds - referenceSeconds,
  timeBasis: analysis?.timeBasis ?? null,
  excludedGapCount: analysis?.gaps.length ?? null,
  withheld: analysis?.unavailableReason ?? (analysis ? null : result.court ?? 'No analysis'),
}, null, 2));
