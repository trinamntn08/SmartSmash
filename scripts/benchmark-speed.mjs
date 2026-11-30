import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { METRIC_VERSION } from '../src/measurement/contracts.ts';
import { benchmarkPairedSpeed } from './paired-speed-benchmark.ts';

const { values } = parseArgs({ options: { pairs: { type: 'string' } } });
if (!values.pairs) throw new Error('Use --pairs path/to/paired-smash-measurements.json.');
const pairs = JSON.parse((await readFile(values.pairs, 'utf8')).replace(/^\uFEFF/, ''));
console.log(JSON.stringify(benchmarkPairedSpeed(pairs, METRIC_VERSION), null, 2));
