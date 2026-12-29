import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const exe = process.argv[2];
const work = mkdtempSync(join(tmpdir(), 'smartsmash desktop '));
const recording = join(work, 'sample µ.mp4');
const worker = fileURLToPath(new URL('./worker.mjs', import.meta.url));
const ref = id => ({ id, version: 1 });
const graph = {
  schemaVersion: 2, id: 'scale',
  nodes: [
    { id: 'source', stepType: ref('input'), algorithm: ref('read'), params: {} },
    { id: 'result', stepType: ref('scale'), algorithm: ref('multiply'), params: { factor: 3 } },
  ],
  edges: [{ from: { node: 'source', port: 'out' }, to: { node: 'result', port: 'sample' } }],
};
const catalog = [
  { contract: ref('input'), title: 'Source', inputs: {}, output: { port: 'out', schema: 'sample@1' },
    algorithms: [{ ref: ref('read'), title: 'Read', defaults: { mode: 'normal' }, parameters: {} }] },
  { contract: ref('scale'), title: 'Scale', inputs: { sample: { schema: 'sample@1', optional: true } },
    output: { port: 'out', schema: 'scaled@1' }, algorithms: [{
      ref: ref('multiply'), title: 'Multiply', defaults: { factor: 2 },
      parameters: { factor: { integer: true, min: 1, max: 10, label: 'Factor' } },
    }] },
];
const save = (name, value) => writeFileSync(join(work, name), JSON.stringify(value));
function run(label, { input, exit = 0, args = [], open = true, path = recording } = {}) {
  const out = join(work, label);
  if (input) save('edit.json', input);
  const result = spawnSync(exe, [
    '--catalog', join(work, 'catalog.json'), '--node', process.execPath, '--worker', worker,
    ...(open ? ['--recording', path] : []), ...(input ? ['--graph', join(work, 'edit.json')] : []),
    '--verify', out, ...args,
  ], { cwd: work, encoding: 'utf8', timeout: 30000, env: { ...process.env, QT_QPA_PLATFORM: 'windows', QT_FORCE_STDERR_LOGGING: '1' } });
  assert.equal(result.status, exit, label + ': ' + (result.error ?? result.stderr));
  if (exit === 2) return result.stderr;
  const read = name => JSON.parse(readFileSync(join(out, name + '.json')));
  return { graph: read('graph'), workspace: read('workspace'), report: read('run') };
}

try {
  save('catalog.json', { catalog, presets: { Scale: graph }, initial: 'Scale' });
  writeFileSync(recording, '');
  const first = run('initial');
  assert.equal(first.report.outputs.result, 21);
  assert.equal(normalize(first.report.outputs.source.recording), recording);
  assert.deepEqual(first.graph, graph);
  const edited = first.workspace;
  edited.graph.nodes[1].params.factor = 5;
  edited.positions.result.x = 351;
  const second = run('edit', { input: edited });
  assert.deepEqual(second.graph, edited.graph);
  assert.deepEqual(second.workspace.positions, edited.positions);
  assert.equal(second.report.outputs.result, 35);

  const relative = run('relative', { path: basename(recording) });
  assert.equal(normalize(relative.report.outputs.source.recording), recording);
  const fractional = structuredClone(graph);
  fractional.nodes[1].params.factor = 3.5;
  assert.match(run('fractional', { input: fractional, exit: 2 }), /factor.*integer/i);
  const missing = run('missing', { open: false, exit: 1 });
  assert.match(missing.report.nodes.source.reason, /recording/i);
  graph.nodes[0].params.mode = 'empty';
  const empty = run('empty', { input: graph });
  assert.equal(empty.report.outputs.source.reason, 'No visible line.');
  assert.equal(empty.report.outputs.result, 'absent');
  graph.nodes[0].params.mode = 'error';
  const failed = run('failed', { input: graph, exit: 1 });
  assert.equal(failed.report.nodes.source.reason, 'Failed to read frame.');
  for (const [mode, reason] of [
    ['late', 'Unexpected data after the final analysis result.'],
    ['bad-event', 'The analysis worker returned an invalid update.'],
    ['bad-exit', 'Decoder exited.'],
    ['ok-bad-exit', 'The analysis worker stopped without a valid result.'],
  ]) {
    graph.nodes[0].params.mode = mode;
    const rejected = run(mode, { input: graph, exit: 1 });
    assert.equal(rejected.report.nodes.source.reason, reason);
    assert.equal(rejected.report.outputs.source, undefined);
    if (mode === 'bad-exit' || mode === 'ok-bad-exit') assert.equal(rejected.report.outputs.result, undefined);
  }
  graph.nodes[0].params.mode = 'normal';
  const retry = run('retry', { input: graph });
  assert.equal(retry.report.outputs.source.value, 7);
  assert.equal(retry.report.outputs.result, 21);
  graph.nodes[0].params.mode = 'wait';
  const stop = run('stop', { input: graph, args: ['--cancel-on-progress'] });
  assert.equal(stop.report.phase, 'cancelled');
  const pid = Number(readFileSync(recording + '.pid'));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
} finally {
  rmSync(work, { recursive: true, force: true });
}
