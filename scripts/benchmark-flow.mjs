import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { distribution } from './benchmark-stats.ts';
import { scorePlayerMovement } from './player-benchmark.ts';

const { values: args } = parseArgs({ options: {
  video: { type: 'string' }, a: { type: 'string' }, b: { type: 'string' },
  'player-labels': { type: 'string' }, 'box-labels': { type: 'string' },
} });
if (!args.video || !args.a || !args.b || !args['player-labels'] || !args['box-labels']) {
  throw new Error('Use --video CLIP.mp4 --a A.json --b B.json --player-labels LABELS.json --box-labels BOXES.json.');
}

async function load(path) {
  const bytes = await readFile(path);
  return { data: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')), sha256: createHash('sha256').update(bytes).digest('hex') };
}

function requireSameExperiment(a, b) {
  if (a?.schemaVersion !== 1 || b?.schemaVersion !== 1 || a.phase !== 'complete' || b.phase !== 'complete'
    || !a.resolvedGraph || !b.resolvedGraph) throw new Error('Supply two completed SmartSmash flow exports.');
  if (!/^[a-f0-9]{64}$/.test(a.provenance?.sourceCodeSha256)) throw new Error('Export both runs from a build with a source fingerprint.');
  for (const field of ['source', 'provenance', 'framePlan', 'court', 'alignment']) {
    if (!isDeepStrictEqual(a[field], b[field])) throw new Error(`Both runs must use the same ${field}.`);
  }
  function otherSettings({ resolvedGraph }) {
    return { ...resolvedGraph, nodes: resolvedGraph.nodes.map((node) => node.contract.id === 'player.detect'
      ? { ...node, algorithm: null } : node) };
  }
  const detectors = [a, b].map(({ resolvedGraph }) => resolvedGraph.nodes.filter(({ contract }) => contract.id === 'player.detect'));
  if (!isDeepStrictEqual(otherSettings(a), otherSettings(b)) || detectors.some((nodes) => nodes.length !== 1)
    || isDeepStrictEqual(detectors[0][0].algorithm, detectors[1][0].algorithm)) {
    throw new Error('The comparison must change exactly one player detector algorithm.');
  }
  return detectors.map(([{ algorithm }]) => algorithm);
}

function overlap(a, b) {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return width * height / (a.width * a.height + b.width * b.height - width * height);
}

function matchBoxes(labels, boxes) {
  let best = [];
  let bestOverlap = 0;
  function search(index, matches, taken, score) {
    if (index === labels.length) {
      if (matches.length > best.length || (matches.length === best.length && score > bestOverlap)) {
        bestOverlap = score;
        best = matches;
      }
      return;
    }
    for (const [candidate, box] of boxes.entries()) {
      if (taken.has(candidate)) continue;
      const iou = overlap(labels[index], box);
      if (iou >= 0.5) search(index + 1, [...matches, { target: index, candidate, iou }], new Set([...taken, candidate]), score + iou);
    }
    search(index + 1, matches, taken, score);
  }
  search(0, [], new Set(), 0);
  return best;
}

function scoreBoxes(run, labels) {
  const { width, height, sourceSha256 } = run.source;
  if (labels?.schemaVersion !== 1 || labels.sourceSha256 !== sourceSha256 || labels.width !== width
    || labels.height !== height || !Array.isArray(labels.frames) || !labels.frames.length) {
    throw new Error('Use source-linked box labels with the same oriented dimensions.');
  }
  const valid = (box) => box && [box.x, box.y, box.width, box.height].every(Number.isFinite)
    && box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 && box.x + box.width <= width && box.y + box.height <= height;
  const detections = new Map(run.detections?.map((row) => [row.frameId, row]));
  const sampling = new Map(run.framePlan?.players.map((frame) => [frame.frameId, frame.presentationUs]));
  const seen = new Set();
  const frames = labels.frames.map(({ frameId, timeUs, boxes, ignore = [] }) => {
    if (!sampling.has(frameId) || sampling.get(frameId) !== timeUs || seen.has(frameId) || !Array.isArray(boxes)
      || boxes.length > 2 || !boxes.every(valid) || !Array.isArray(ignore) || !ignore.every(valid)) {
      throw new Error('Box labels need unique sampled frame IDs, exact presentation times and valid near-side boxes.');
    }
    seen.add(frameId);
    const row = detections.get(frameId);
    const candidates = row?.boxes.filter(({ eligible }) => eligible) ?? [];
    const matches = matchBoxes(boxes, candidates);
    const ignored = candidates.filter((box, index) => !matches.some((match) => match.candidate === index)
      && ignore.some((region) => overlap(box, region) >= 0.5)).length;
    return { frameId, timeUs, observed: Boolean(row && row.offset !== null), matches, ignored,
      excludedByCourtPolicy: (row?.boxes.length ?? 0) - candidates.length,
      tp: matches.length, fp: candidates.length - matches.length - ignored, fn: boxes.length - matches.length };
  });
  const tp = frames.reduce((sum, frame) => sum + frame.tp, 0);
  const fp = frames.reduce((sum, frame) => sum + frame.fp, 0);
  const fn = frames.reduce((sum, frame) => sum + frame.fn, 0);
  return {
    frames, tp, fp, fn, skipped: frames.filter(({ observed }) => !observed).length,
    precision: tp + fp ? tp / (tp + fp) : null, recall: tp + fn ? tp / (tp + fn) : null,
    iou: distribution(frames.flatMap(({ matches }) => matches.map(({ iou }) => iou))),
  };
}

async function reviewInChrome(recording, runs, frameNumbers) {
  const server = await createServer({
    configFile: false, publicDir: false, logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    plugins: [{ name: 'flow-review', configureServer(vite) {
      vite.middlewares.use('/__flow-review', (_request, response) => {
        response.setHeader('content-type', 'text/html');
        response.end('<!doctype html><meta charset="utf-8"><input type="file" />');
      });
    } }],
  });
  let browser;
  try {
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage();
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/__flow-review`);
    await page.locator('input').setInputFiles(resolve(recording));
    return await page.evaluate(async ({ runs, frameNumbers }) => {
      const { collectFlowObservations } = await import('/scripts/rd/flow-review-browser.ts');
      return collectFlowObservations(document.querySelector('input').files[0], runs, frameNumbers);
    }, { runs, frameNumbers });
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
  }
}

const [a, b, playerLabels, boxLabels] = await Promise.all([args.a, args.b, args['player-labels'], args['box-labels']].map(load));
const detectors = requireSameExperiment(a.data, b.data);
const [boxA, boxB] = [a, b].map(({ data }) => scoreBoxes(data, boxLabels.data));
const { points, finalFrame } = await reviewInChrome(args.video, [a.data, b.data], playerLabels.data.frames.map((frame) => frame.frameNumber));
const [trackingA, trackingB] = points.map((frames) => scorePlayerMovement(playerLabels.data, frames, finalFrame));
const delta = (first, second) => first === null || second === null ? null : second - first;
console.log(JSON.stringify({ schemaVersion: 1, qualification: 'development', source: a.data.source, detectors,
  iouMinimum: 0.5, scoredBoxes: 'after-near-side-eligibility', runSha256: [a.sha256, b.sha256],
  labels: { players: playerLabels.sha256, boxes: boxLabels.sha256 },
  a: { boxes: boxA, tracking: trackingA }, b: { boxes: boxB, tracking: trackingB },
  delta: { precision: delta(boxA.precision, boxB.precision), recall: delta(boxA.recall, boxB.recall),
    sampledTrackCoverage: delta(trackingA.sampledCoverage, trackingB.sampledCoverage) },
}, null, 2));
