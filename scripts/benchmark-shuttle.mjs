import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { benchmarkShuttle, shuttleTemplate } from './shuttle-benchmark.ts';

const { values } = parseArgs({ options: {
  run: { type: 'string' }, labels: { type: 'string' }, template: { type: 'boolean' },
} });
if (!values.run || !!values.template === !!values.labels || (values.run === '-' && values.labels === '-')) {
  throw new Error('Use --run DIAGNOSTICS.json with either --template or --labels REVIEW.json. Use - for stdin.');
}

function load(path) {
  const data = readFileSync(path === '-' ? 0 : path);
  return { value: JSON.parse(data.toString('utf8').replace(/^\uFEFF/, '')), sha256: createHash('sha256').update(data).digest('hex') };
}

const run = load(values.run);
const labels = values.labels && load(values.labels);
const result = labels ? {
  runSha256: run.sha256, labelsSha256: labels.sha256, ...benchmarkShuttle(run.value, labels.value),
} : shuttleTemplate(run.value);
console.log(JSON.stringify(result, null, 2));
