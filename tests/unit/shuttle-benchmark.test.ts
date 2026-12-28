import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

const source = { sourceSha256: 'a'.repeat(64), trackId: 2, width: 640, height: 360, framingId: 'rotated' };
const row = (i: number) => ({ frameId: source.sourceSha256 + ':2:' + i, timeUs: i * 10_000 });
const point = (x: number) => ({ x, y: 120 });
const candidates = [0, 1, 2, 3, 4, 5].map(i => ({
  ...row(i), inference: { backend: 'cpu', modelSha256: 'b'.repeat(64) },
  candidates: [{ point: point(10 + i * 10), strength: 10 }, { point: point(300), strength: 80 }],
}));
const tracks = candidates.map(({ frameId, timeUs, candidates }, i) => ({
  frameId, timeUs, point: i === 1 ? null : candidates[i === 2 ? 1 : 0].point, predicted: point(20),
  segment: i < 3 ? 1 : 2, cutBefore: i === 3,
}));
const strikes = [1, 2, 20, 32, 90].map(i => ({ ...row(i), kind: 'return', side: 'far' }));
const stages = [
  ['detect', 'shuttle.detect', 'shuttle-candidates@1', candidates],
  ['track', 'shuttle.track', 'shuttle-tracks@1', tracks],
  ['window', 'shuttle.refine', 'shuttle-candidates@1', candidates.slice(0, 3)],
  ['cue', 'contact.candidates', 'contact-candidates@1', strikes],
  ['hits', 'contact.detect', 'contact-events@1', strikes],
  ['shots', 'shot.classify', 'shot-classes@1', strikes.map(r => ({ ...r, kind: 'smash' }))],
  ['unavailable', 'shuttle.detect', 'shuttle-candidates@1', null],
] as const;
const run = {
  source, schemaVersion: 1, phase: 'complete', id: 'x1', provenance: { sourceCodeSha256: 'c'.repeat(64) },
  resolvedGraph: {
    nodes: stages.map(([id, name]) => ({ id, contract: { id: name, version: 1 },
      algorithm: { id: id === 'detect' ? 'wasb' : id, version: 1 }, params: id === 'detect' ? { crop: 1 } : {} })),
    edges: [{ from: { node: 'detect', port: 'candidates' }, to: { node: 'track', port: 'candidates' } }],
  },
  nodes: stages.map(([id]) => ({ id, timingMs: 200, status: 'complete' })),
  artifacts: stages.map(([nodeId, , schema, value]) => ({ nodeId, schema, key: nodeId,
    outcome: value ? { status: 'ok', value } : { status: 'unsupported-input', reason: 'Missing weights' } })),
};
const labels = {
  ...source, schemaVersion: 1, session: 'a', split: 'development', view: 'side',
  review: { kind: 'human', reviewer: 'a', secondReviewer: 'b', adjudicator: null },
  reviewedRanges: [{ startUs: 0, endUs: 400_000 }], deadRanges: [{ startUs: 30_000, endUs: 50_000 }],
  frames: [
    { ...row(0), visibility: 'visible', point: point(11), cork: point(13) },
    { ...row(1), visibility: 'visible', point: point(20) },
    { ...row(2), visibility: 'visible', point: point(30), otherCourt: point(302) },
    { ...row(3), visibility: 'absent' }, { ...row(4), visibility: 'occluded' },
    { ...row(5), visibility: 'unknown' }, { ...row(8), visibility: 'visible', point: point(90) },
  ],
  rallies: [{ startUs: 10_000, endUs: 400_000, completeness: 'partial', contacts: [
    { timeUs: 10_000, earliestUs: 0, latestUs: 20_000, kind: 'return', shot: 'smash', side: 'near' },
    { timeUs: 190_000, earliestUs: 180_000, latestUs: 195_000, kind: 'return', shot: 'clear', side: 'far' },
    { timeUs: 400_000, earliestUs: 390_000, latestUs: 400_000, kind: 'return', shot: 'smash', side: null },
  ] }],
};

async function load() {
  expect(existsSync('scripts/shuttle-benchmark.ts')).toBe(true);
  return import('../../scripts/shuttle-benchmark');
}

it('builds a blind template with only source coordinates and review metadata, including negative intervals', async () => {
  const { shuttleTemplate } = await load();
  const result = shuttleTemplate(run);
  expect(result).toMatchObject({ ...source, review: { reviewer: '' }, deadRanges: [], reviewedRanges: [], rallies: [] });
  expect(result.frames).toHaveLength(6);
  expect(result.frames[0]).toMatchObject({ ...row(0), visibility: 'unknown', point: null, cork: null });
  expect(JSON.stringify(result)).not.toContain('wasb');
  const cli = execFileSync(process.execPath, ['scripts/benchmark-shuttle.mjs', '--run', '-', '--template'],
    { input: JSON.stringify(run), encoding: 'utf8' });
  expect(JSON.parse(cli)).toEqual(result);
});

it('reports observed-only coverage, nearest candidate errors, missed frames, dead time, crop and rejection reasons', async () => {
  const { benchmarkShuttle } = await load();
  const report = benchmarkShuttle(run, labels);
  expect(report.artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'detect', crop: 'court-and-air', backend: 'cpu', rowsPerSecond: 30,
    positions: expect.objectContaining({ visible: 4, localized: 3, unsampledVisible: 1, recall: 0.75,
      deadFrames: 3, deadProposals: 6, occluded: 1, absent: 1, unknown: 1, corkErrorPx: { median: 3, p90: 3, count: 1 } }),
  }));
  expect(report.artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'track', crop: 'court-and-air', positions: expect.objectContaining({
      observed: 5, longestRun: 3, segments: 2, localized: 1, recall: 0.25, otherCourt: 1, absentDetections: 1,
      errorPx: { median: 135.5, p90: 270, count: 2 }, deadFrames: 3, deadProposals: 3,
    }),
  }));
  expect(report.artifacts).toContainEqual(expect.objectContaining({ nodeId: 'unavailable', reason: 'Missing weights' }));
});

it('scores proposals, contacts, side, native window recall and shot confusion across all reviewed contacts', async () => {
  const { benchmarkShuttle } = await load();
  const { artifacts } = benchmarkShuttle(run, labels);
  for (const nodeId of ['cue', 'hits', 'shots']) expect(artifacts).toContainEqual(expect.objectContaining({
    nodeId, events: expect.objectContaining({
      reference: 3, predictions: 4, excluded: 1, matches: 2, inBracket: 1, precision: 0.5,
      recall: 2 / 3, biasUs: 5000, errorUs: { median: 5000, p90: 10000, count: 2 },
    }),
  }));
  expect(artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'window', windows: { reference: 3, covered: 1, recall: 1 / 3 },
  }));
  expect(artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'hits', events: expect.objectContaining({ side: { correct: 1, incorrect: 1, unknown: 0 } }),
  }));
  expect(artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'shots', events: expect.objectContaining({
      smash: { truePositive: 1, falsePositive: 3, missed: 1, precision: 0.25, recall: 0.5 },
      confusion: { 'smash/smash': 1, 'clear/smash': 1, 'smash/missed': 1, 'none/smash': 2 },
    }),
  }));
});

it('rejects source mismatches, forged frame times, non-human reviews, mixed sessions, and malformed positions', async () => {
  const { benchmarkShuttle } = await load();
  for (const partial of [
    { trackId: 3 }, { framingId: 'resized' }, { sourceSha256: 'd'.repeat(64) }, { width: 720 },
    { frames: [{ ...labels.frames[0], timeUs: 1 }] }, { frames: [labels.frames[0], labels.frames[0]] },
    { frames: [{ ...labels.frames[0], point: point(640) }] }, { frames: [{ ...labels.frames[1], point: null }] },
    { review: { kind: 'automatic', reviewer: 'model' } }, { review: { kind: 'human', reviewer: 'a', secondReviewer: 'a' } },
    { split: 'development+holdout' }, { deadRanges: [{ startUs: 0, endUs: 50_000 }] },
  ]) expect(() => benchmarkShuttle(run, { ...labels, ...partial })).toThrow();
  expect(() => benchmarkShuttle({ ...run, phase: 'failed' }, labels)).toThrow();
});

it('leaves unreviewed contacts and unresolved position metrics unavailable', async () => {
  const { benchmarkShuttle } = await load();
  const { artifacts } = benchmarkShuttle(run, {
    ...labels, frames: [], deadRanges: [], reviewedRanges: [], rallies: [],
  });
  expect(artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'hits', events: expect.objectContaining({ reference: 0, excluded: 5, precision: null, recall: null }),
  }));
  expect(artifacts).toContainEqual(expect.objectContaining({
    nodeId: 'track', positions: expect.objectContaining({ recall: null, errorPx: { median: null, p90: null, count: 0 } }),
  }));
});

it('keeps tracker output from native windows out of the blind frame template', async () => {
  const { shuttleTemplate } = await load();
  const refined = {
    ...run, resolvedGraph: { ...run.resolvedGraph, edges: [
      { from: { node: 'window', port: 'candidates' }, to: { node: 'track', port: 'candidates' } },
    ] },
    artifacts: run.artifacts.map(a => a.nodeId === 'detect' ? {
      ...a, outcome: { status: 'ok', value: [candidates[0], candidates[2]] },
    } : a),
  };
  expect(shuttleTemplate(refined).frames.map(f => f.timeUs)).toEqual([0, 20_000]);
});

it('matches flight and rally times only inside the same contiguous reviewed range', async () => {
  const { benchmarkShuttle } = await load();
  const inputs = [
    { id: 'fit', schema: 'flight-estimates@1', value: { flights: [
      { startUs: 30_000, endUs: 35_000, crossingUs: 32_000, landingM: { x: 2, y: 3 } },
    ] } },
    { id: 'play', schema: 'rally-intervals@1', value: { intervals: [
      { start: { timeUs: 30_000 }, end: { timeUs: 35_000 } },
    ] } },
  ];
  const data = {
    ...run, resolvedGraph: { ...run.resolvedGraph, nodes: inputs.map(({ id }) => ({ ...run.resolvedGraph.nodes[0], id })) },
    artifacts: inputs.map(({ id: nodeId, schema, value }) => ({ nodeId, schema, outcome: { status: 'ok', value } })),
  };
  const review = { ...labels, reviewedRanges: [{ startUs: 0, endUs: 15_000 }, { startUs: 25_000, endUs: 40_000 }],
    rallies: [{ startUs: 10_000, endUs: 14_000, completeness: 'complete', contacts: [{
      timeUs: 10_000, earliestUs: 0, latestUs: 14_000, kind: 'serve', flightEndUs: 35_000,
      crossingUs: 33_000, landingM: { x: 2, y: 1 },
    }] }] };
  expect(benchmarkShuttle(data, review).artifacts).toMatchObject([
    { flights: { supportEndErrorUs: { count: 0 } } }, { rallies: { startErrorUs: { count: 0 } } },
  ]);
  expect(benchmarkShuttle(data, { ...review, reviewedRanges: labels.reviewedRanges }).artifacts).toMatchObject([
    { flights: { supportEndErrorUs: { count: 1 }, crossingErrorUs: { median: 1000 }, landingErrorM: { p90: 2 } } },
    { rallies: { startErrorUs: { count: 1, median: 20_000 } } },
  ]);
});

it('rejects mixed model provenance within a detector artifact', async () => {
  const { benchmarkShuttle } = await load();
  for (const inference of [{ ...candidates[0].inference, modelSha256: 'c'.repeat(64) },
    { ...candidates[0].inference, backend: 'gpu' }, undefined]) {
    const data = { ...run, artifacts: [{ ...run.artifacts[0], outcome: {
      status: 'ok', value: [candidates[0], { ...candidates[1], inference }],
    } }] };
    expect(() => benchmarkShuttle(data, labels)).toThrow(/model provenance/i);
  }
});

it('allows cuts and unaligned temporal frames to omit model provenance while keeping them in coverage', async () => {
  const { benchmarkShuttle } = await load();
  const skipped = { ...row(0), candidates: [], cutBefore: true, offset: { x: 0, y: 0 } };
  const lost = { ...row(2), candidates: [], cutBefore: false, offset: null };
  const aligned = { ...candidates[1], cutBefore: false, offset: { x: 0, y: 0 } };
  const score = (value: unknown[]) => benchmarkShuttle({ ...run, artifacts: [
    { ...run.artifacts[0], outcome: { status: 'ok', value } },
  ] }, labels).artifacts[0];
  expect(score([skipped, aligned, lost])).toMatchObject({
    rows: 3, ...aligned.inference, positions: { observed: 1, unsampledVisible: 1 },
  });
  expect(score([skipped, lost])).toMatchObject({ rows: 2, backend: 'unknown', modelSha256: null, positions: { observed: 0 } });
  expect(() => score([skipped, { ...aligned, inference: undefined }])).toThrow(/model provenance/i);
  expect(() => score([skipped, aligned, { ...lost, candidates: aligned.candidates }])).toThrow(/model provenance/i);
  expect(() => score([skipped, aligned, { ...candidates[3], inference: { ...aligned.inference, backend: 'gpu' } }]))
    .toThrow(/model provenance/i);
});

it('counts zero-trigger refinement as missed coverage and distinguishes track switches from a clean restart', async () => {
  const { benchmarkShuttle } = await load();
  const modified = tracks.map((r, i) => i === 1 ? { ...r, point: point(20) } : r);
  const data = { ...run, artifacts: [
    { ...run.artifacts[1], outcome: { status: 'ok', value: modified } },
    { ...run.artifacts[2], outcome: { status: 'insufficient-evidence', reason: 'No contacts' } },
  ] };
  expect(benchmarkShuttle(data, labels).artifacts).toMatchObject([
    { positions: { identitySwitches: 1, otherCourt: 1 } },
    { windows: { reference: 3, covered: 0, recall: 0 }, reason: 'No contacts' },
  ]);
  expect(benchmarkShuttle(run, labels).artifacts[1]).toMatchObject({ positions: { identitySwitches: 0 } });
});
