import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { scoreCourtFrame } from './court-benchmark.ts';

const { values: args } = parseArgs({ options: {
  report: { type: 'string' }, clip: { type: 'string' }, labels: { type: 'string' }, repeat: { type: 'string', default: '1' },
} });
const repeat = Number(args.repeat);
if (!args.report || !args.clip || !args.labels || !Number.isSafeInteger(repeat) || repeat < 1) {
  throw new Error('Use --report report.json --clip CLIP_ID --labels LABELS.json [--repeat 1].');
}

const readJson = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const [report, labels] = await Promise.all([readJson(args.report), readJson(args.labels)]);
const runs = Array.isArray(report?.runs) ? report.runs.filter((run) =>
  run?.clipId === args.clip && run.mode === 'analysis' && run.repeat === repeat) : [];
if (report?.schemaVersion !== 1 || runs.length !== 1 || !runs[0].courtObservation) {
  throw new Error('Use a replay report with one court observation for the selected analysis trial.');
}

const score = scoreCourtFrame(labels, runs[0].courtObservation);
console.log(JSON.stringify({ schemaVersion: 1, revision: report.revision, clipId: args.clip, repeat, ...score }, null, 2));
