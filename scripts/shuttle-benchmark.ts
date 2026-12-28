import type {
  ActivePlayAnalysis, ContactCandidate, ContactEvent, FlightAnalysis, FlowRun, FlowSource, FramePlan, Point, ShotClass,
  ShuttleCandidateSample, ShuttleTrackSample,
} from '../src/analysis/badminton/ports.ts';
import { distribution } from './benchmark-stats.ts';
import { matchContactTimes, readRallyLabels, type RallyLabels } from './rally-benchmark.ts';

type Range = { startUs: number; endUs: number };
type Position = ShuttleCandidateSample | ShuttleTrackSample;
type Prediction = ContactCandidate | ContactEvent | ShotClass;
type Contact = RallyLabels['rallies'][number]['contacts'][number] & {
  side?: ContactEvent['side'];
  shot?: ShotClass['kind'];
  flightEndUs?: number;
  crossingUs?: number;
  landingM?: Point;
};
interface Frame extends ContactCandidate {
  visibility: 'visible' | 'occluded' | 'absent' | 'unknown';
  point?: Point | null;
  cork?: Point | null;
  otherCourt?: Point | null;
}
interface Review extends RallyLabels {
  session: string;
  view: string;
  split: 'development' | 'holdout';
  review: { kind: 'human' | 'pilot' | 'synthetic'; reviewer: string; secondReviewer?: string; adjudicator?: string };
  frames: Frame[];
  deadRanges: Range[];
  trackId: number;
  framingId: string;
  width: number;
  height: number;
}

// Freeze rules before comparing detectors. Distances use oriented source pixels, times use presentation µs.
const rules = { radiusPx: 8, toleranceUs: 67_000, maxGapUs: 112_000 };
const kinds = ['serve', 'smash', 'half-smash', 'clear', 'drive', 'drop', 'other', 'unknown'];
const ratio = (count: number, total: number) => total ? count / total : null;
const stats = (values: number[]) => ({ ...distribution(values), count: values.length });
const bias = (values: number[]) => ratio(values.reduce((sum, value) => sum + value, 0), values.length);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const timestamp = (n: number) => Number.isSafeInteger(n) && n >= 0;
const text = (value: string) => typeof value === 'string' && value.trim().length > 0;
function inside(p: Point, { width, height }: Pick<FlowSource, 'width' | 'height'>) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x < width && p.y < height;
}
function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function indexRun(input: unknown) {
  const run = input as FlowRun;
  assert(run?.schemaVersion === 1 && run.phase === 'complete' && run.resolvedGraph && Array.isArray(run.artifacts)
    && run.artifacts.length, 'Supply a complete SmartFlow diagnostics export with artifacts.');
  const { sourceSha256, trackId, width, height, framingId } = run.source;
  assert(/^[a-f0-9]{64}$/.test(sourceSha256) && [trackId, width, height].every(n => Number.isSafeInteger(n) && n > 0)
    && text(framingId), 'Missing recording identity.');
  const source = { sourceSha256, trackId, width, height, framingId };
  const graph = run.resolvedGraph;
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const reports = new Map(run.nodes.map(n => [n.id, n]));
  const timestamps = new Map<string, number>();
  const frames = new Map<number, string>();
  const prefix = sourceSha256 + ':' + trackId + ':';
  function register(frameId: string, timeUs: number) {
    assert(timestamp(timeUs) && frameId.startsWith(prefix) && /^(0|[1-9]\d*)$/.test(frameId.slice(prefix.length))
      && (timestamps.get(frameId) ?? timeUs) === timeUs && (frames.get(timeUs) ?? frameId) === frameId,
    'Frame identity, track or presentation time mismatch.');
    timestamps.set(frameId, timeUs);
    frames.set(timeUs, frameId);
  }
  const artifacts = run.artifacts;
  const seen = new Set<string>();
  const blind = new Set<number>();
  for (const { schema, nodeId, outcome } of artifacts) {
    assert(nodes.has(nodeId) && !seen.has(nodeId), 'Unrecognized or duplicate artifact.');
    seen.add(nodeId);
    if (outcome.status !== 'ok') continue;
    if (schema === 'frame-plan@1') {
      for (const { frameId, presentationUs } of (outcome.value as FramePlan).shuttle ?? []) {
        register(frameId, presentationUs);
        blind.add(presentationUs);
      }
    }
    const positions = schema === 'shuttle-candidates@1' || schema === 'shuttle-tracks@1';
    if (!positions && schema !== 'contact-events@1' && schema !== 'contact-candidates@1' && schema !== 'shot-classes@1') continue;
    let previous = -1;
    for (const { frameId, timeUs } of outcome.value as ContactCandidate[]) {
      register(frameId, timeUs);
      assert(timeUs > previous, 'Expected strictly ordered, unique frame evidence.');
      previous = timeUs;
      // Only a whole-clip detector or frame plan can contribute to independent review.
      // A tracker may have received a sparse, trigger-selected upstream refinement.
      if (positions && nodes.get(nodeId)?.contract.id === 'shuttle.detect') blind.add(timeUs);
    }
  }
  return { source, graph, reports, nodes, artifacts, register, blind, frames, run };
}

/** Deliberately omit predicted events, points, classes and trigger-selected windows. */
export function shuttleTemplate(input: unknown) {
  const { source, blind, frames } = indexRun(input);
  return {
    ...source, schemaVersion: 1, session: '', split: 'development', view: '',
    review: { kind: 'human', reviewer: '', secondReviewer: null, adjudicator: null },
    frames: [...blind].sort((a, b) => a - b).map(timeUs => ({
      frameId: frames.get(timeUs)!, timeUs, visibility: 'unknown', point: null, cork: null, otherCourt: null,
    })),
    reviewedRanges: [], deadRanges: [], rallies: [],
  };
}

function readLabels(value: unknown, { source, register }: ReturnType<typeof indexRun>) {
  const labels = value as Review;
  assert(labels?.schemaVersion === 1 && Object.keys(source).every(key =>
    source[key as keyof typeof source] === labels[key as keyof typeof source]), 'Labels do not match the recording or framing.');
  const { review, view, session, split, frames, deadRanges, reviewedRanges, rallies } = labels;
  assert(text(view) && text(session) && ['development', 'holdout'].includes(split)
    && ['human', 'pilot', 'synthetic'].includes(review?.kind) && text(review.reviewer)
    && (review.secondReviewer == null || (text(review.secondReviewer) && review.reviewer.trim() !== review.secondReviewer.trim()))
    && (review.adjudicator == null || (review.secondReviewer && text(review.adjudicator))),
  'Include session, view, split and reviewer provenance. Automatic output is not independent review.');
  assert(Array.isArray(frames) && Array.isArray(deadRanges) && Array.isArray(reviewedRanges) && Array.isArray(rallies),
    'Missing frame or interval labels.');
  let previous = -1;
  for (const f of frames) {
    register(f.frameId, f.timeUs);
    assert(f.timeUs > previous && ['visible', 'occluded', 'absent', 'unknown'].includes(f.visibility)
      && (f.visibility === 'visible' ? inside(f.point!, source) : f.point == null && f.cork == null)
      && (f.cork == null || inside(f.cork, source)) && (f.otherCourt == null || inside(f.otherCourt, source)),
    'Expected ordered frame labels with a unique, in-bounds point for each visible shuttle.');
    previous = f.timeUs;
  }
  if (reviewedRanges.length || rallies.length) readRallyLabels(labels, source.sourceSha256, Number.MAX_SAFE_INTEGER);
  const contacts: Contact[] = rallies.flatMap(rally => rally.contacts);
  for (const c of contacts) {
    assert((c.side == null || ['near', 'far'].includes(c.side)) && (c.shot == null || kinds.includes(c.shot))
      && (c.flightEndUs == null || (timestamp(c.flightEndUs) && c.flightEndUs >= c.timeUs))
      && (c.crossingUs == null || (timestamp(c.crossingUs) && c.crossingUs >= c.timeUs
        && (c.flightEndUs == null || c.crossingUs <= c.flightEndUs)))
      && (c.landingM == null || (Number.isFinite(c.landingM.x) && Number.isFinite(c.landingM.y))),
    'Invalid side, shot or flight labels.');
  }
  previous = -1;
  for (const r of deadRanges) {
    assert(timestamp(r.startUs) && timestamp(r.endUs) && r.startUs > previous && r.endUs >= r.startUs
      && !contacts.some(c => c.earliestUs <= r.endUs && c.latestUs >= r.startUs), 'Invalid dead time or contact in dead time.');
    previous = r.endUs;
  }
  return { ...labels, contacts };
}
type Labels = ReturnType<typeof readLabels>;

// All lists are ordered. Do not compare events on opposite sides of a gap in human review.
function inRanges<T extends { timeUs: number }>(rows: readonly T[], ranges: readonly Range[]) {
  let index = 0;
  return ranges.map(({ startUs, endUs }) => {
    while (index < rows.length && rows[index].timeUs < startUs) index++;
    const start = index;
    while (index < rows.length && rows[index].timeUs <= endUs) index++;
    return rows.slice(start, index);
  });
}

function reviewedPairs(times: number[], predicted: number[], ranges: readonly Range[]) {
  const grouped = (values: number[]) => inRanges(values.map(timeUs => ({ timeUs })), ranges)
    .map(batch => batch.map(row => row.timeUs));
  const detected = grouped(predicted);
  return grouped(times).flatMap((refs, i) => matchContactTimes(refs, detected[i], rules.toleranceUs));
}

function positions(rows: Position[], labels: Labels) {
  const proposals = new Map<number, { points: Point[]; segment: number | null; index: number }>();
  const dead = new Set(inRanges(rows, labels.deadRanges).flat().map(r => r.timeUs));
  const segments = new Set<number>();
  const gaps: number[] = [];
  let deadProposals = 0, observed = 0, longestRun = 0, streak = 0, previousUs = -1, segment: number | null = null;
  for (const [index, r] of rows.entries()) {
    const points = 'candidates' in r ? r.candidates.map(c => c.point) : r.point ? [r.point] : [];
    assert(points.every(p => inside(p, labels)), 'Shuttle position outside source pixels.');
    if (dead.has(r.timeUs)) deadProposals += points.length;
    const id = 'segment' in r ? r.segment : null;
    proposals.set(r.timeUs, { points, segment: id, index });
    if (!points.length || r.cutBefore || id !== segment || r.timeUs - previousUs > rules.maxGapUs) streak = 0;
    if (!points.length) continue;
    if (id != null) segments.add(id);
    if (previousUs >= 0) gaps.push(r.timeUs - previousUs);
    previousUs = r.timeUs;
    segment = id;
    observed++;
    longestRun = Math.max(longestRun, ++streak);
  }
  const errors: number[] = [], cork: number[] = [], dx: number[] = [], dy: number[] = [];
  const counts = { visible: 0, absent: 0, occluded: 0, unknown: 0 };
  let localized = 0, otherCourt = 0, unsampledVisible = 0, absentDetections = 0, reviewedProposals = 0;
  let identitySwitches = 0;
  let last: { index: number; segment: number; target: boolean; timeUs: number } | undefined;
  for (const f of labels.frames) {
    const row = proposals.get(f.timeUs);
    const points = row?.points ?? [];
    counts[f.visibility]++;
    if (f.visibility === 'unknown' || f.visibility === 'occluded') continue;
    reviewedProposals += points.length;
    if (f.visibility === 'absent') { if (points.length) absentDetections++; continue; }
    if (!proposals.has(f.timeUs)) unsampledVisible++;
    if (!points.length) continue;
    const target = f.point!;
    // Detector candidate-set recall uses the nearest proposal. Trackers contribute at most one observation.
    const nearest = points.reduce((a, b) => distance(a, target) < distance(b, target) ? a : b);
    const error = distance(nearest, target);
    const onTarget = error <= rules.radiusPx;
    const offCourt = !onTarget && f.otherCourt && distance(nearest, f.otherCourt) <= rules.radiusPx;
    if (onTarget) localized++;
    if (offCourt) otherCourt++;
    // Count confirmed changes between annotated shuttles, never unlabelled gaps or clean restarts.
    if ((onTarget || offCourt) && row?.segment != null) {
      if (last && row.segment === last.segment && row.index === last.index + 1 && last.target !== onTarget
        && f.timeUs - last.timeUs <= rules.maxGapUs && !rows[row.index].cutBefore) identitySwitches++;
      last = { segment: row.segment, index: row.index, target: onTarget, timeUs: f.timeUs };
    }
    errors.push(error);
    dx.push(nearest.x - target.x);
    dy.push(nearest.y - target.y);
    if (f.cork) cork.push(distance(nearest, f.cork));
  }
  return { ...counts, observed, longestRun, segments: segments.size, gapUs: stats(gaps),
    localized, otherCourt, identitySwitches, unsampledVisible, absentDetections, deadFrames: dead.size, deadProposals,
    recall: ratio(localized, counts.visible), proposalPrecision: ratio(localized, reviewedProposals),
    errorPx: stats(errors), corkErrorPx: stats(cork), biasXPx: bias(dx), biasYPx: bias(dy) };
}

function events(rows: readonly Prediction[], labels: Labels, shots: boolean) {
  const { contacts, reviewedRanges } = labels;
  const predictions = inRanges(rows, reviewedRanges);
  const reference = inRanges(contacts, reviewedRanges);
  const signed: number[] = [];
  let inBracket = 0, truePositive = 0, falsePositive = 0, missed = 0;
  let correct = 0, incorrect = 0, unknown = 0, kindCorrect = 0, kindWrong = 0;
  const confusion: Record<string, number> = {};
  function classify(actual: string, predicted: string) {
    if (!shots) return;
    assert([...kinds, 'missed'].includes(predicted), 'Unknown predicted shot class.');
    const key = actual + '/' + predicted;
    confusion[key] = (confusion[key] ?? 0) + 1;
    if (actual === 'unknown') return;
    if (actual === 'smash') {
      if (predicted === 'smash') truePositive++;
      else missed++;
    } else if (predicted === 'smash') falsePositive++;
  }
  for (const [i, targets] of reference.entries()) {
    const actual = new Map(targets.map(c => [c.timeUs, c]));
    const detected = new Map(predictions[i].map(c => [c.timeUs, c]));
    for (const { referenceTimeUs: a, detectedTimeUs: b } of matchContactTimes(
      [...actual.keys()], [...detected.keys()], rules.toleranceUs,
    )) {
      const expected = actual.get(a)!;
      const event = detected.get(b)!;
      actual.delete(a);
      detected.delete(b);
      signed.push(b - a);
      if (expected.earliestUs <= b && b <= expected.latestUs) inBracket++;
      if ('side' in event) {
        if (!expected.side || !event.side) unknown++;
        else if (expected.side === event.side) correct++;
        else incorrect++;
      }
      if ('kind' in event && !shots) {
        if (expected.kind === event.kind) kindCorrect++;
        else kindWrong++;
      }
      classify(expected.shot ?? 'unknown', (event as ShotClass).kind);
    }
    for (const c of actual.values()) classify(c.shot ?? 'unknown', 'missed');
    for (const c of detected.values()) classify('none', (c as ShotClass).kind);
  }
  const total = predictions.reduce((n, batch) => n + batch.length, 0);
  return { reference: contacts.length, predictions: total, excluded: rows.length - total, matches: signed.length,
    precision: ratio(signed.length, total), recall: ratio(signed.length, contacts.length), errorUs: stats(signed.map(Math.abs)),
    biasUs: bias(signed), inBracket, side: { correct, incorrect, unknown }, kindCorrect, kindWrong,
    ...shots ? { confusion, smash: { truePositive, falsePositive, missed, precision: ratio(truePositive, truePositive + falsePositive),
      recall: ratio(truePositive, truePositive + missed) } } : {} };
}

function windows(rows: Position[], { contacts }: Labels) {
  let index = 0, covered = 0;
  for (const contact of contacts) {
    while (index < rows.length && rows[index].timeUs < contact.earliestUs) index++;
    if (index < rows.length && rows[index].timeUs <= contact.latestUs) covered++;
  }
  return { reference: contacts.length, covered, recall: ratio(covered, contacts.length) };
}

function flightScores(analysis: FlightAnalysis, labels: Labels) {
  const predictions = analysis.flights.map(f => ({ ...f, timeUs: f.startUs }));
  const detected = new Map(predictions.map(f => [f.startUs, f]));
  const contacts = new Map(labels.contacts.map(c => [c.timeUs, c]));
  const end: number[] = [], crossing: number[] = [], landing: number[] = [];
  const reasons = new Map<string, number>();
  for (const { reason } of predictions) if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  for (const { referenceTimeUs, detectedTimeUs } of reviewedPairs([...contacts.keys()], [...detected.keys()], labels.reviewedRanges)) {
    const ref = contacts.get(referenceTimeUs)!;
    const flight = detected.get(detectedTimeUs)!;
    if (flight.reason) continue;
    if (ref.flightEndUs != null) end.push(Math.abs(ref.flightEndUs - flight.endUs));
    if (ref.crossingUs != null && flight.crossingUs != null) crossing.push(Math.abs(ref.crossingUs - flight.crossingUs));
    if (ref.landingM && flight.landingM) landing.push(distance(ref.landingM, flight.landingM));
  }
  return { supportEndErrorUs: stats(end), crossingErrorUs: stats(crossing), landingErrorM: stats(landing),
    references: { end: labels.contacts.filter(c => c.flightEndUs != null).length,
      crossing: labels.contacts.filter(c => c.crossingUs != null).length,
      landing: labels.contacts.filter(c => c.landingM).length }, rejections: Object.fromEntries(reasons) };
}

function rallyScores(analysis: ActivePlayAnalysis, labels: Labels) {
  const complete = labels.rallies.filter(r => r.completeness === 'complete');
  const predicted = inRanges(analysis.intervals.map(r => ({ frameId: '', timeUs: r.start.timeUs, endUs: r.end.timeUs })),
    labels.reviewedRanges).flat();
  const pairs = reviewedPairs(complete.map(r => r.startUs), predicted.map(r => r.timeUs), labels.reviewedRanges);
  const expectedEnds = new Map(complete.map(r => [r.startUs, r.endUs]));
  const ends = new Map(predicted.map(r => [r.timeUs, r.endUs]));
  return { completeReferences: complete.length, partialReferences: labels.rallies.length - complete.length,
    startsInReview: predicted.length, startErrorUs: stats(pairs.map(p => Math.abs(p.detectedTimeUs - p.referenceTimeUs))),
    endErrorUs: stats(pairs.map(p => Math.abs(ends.get(p.detectedTimeUs)! - expectedEnds.get(p.referenceTimeUs)!))) };
}

export function benchmarkShuttle(input: unknown, review: unknown) {
  const index = indexRun(input);
  const { run, graph, nodes, reports, source } = index;
  const labels = readLabels(review, index);
  const artifacts = index.artifacts.filter(a => a.schema.startsWith('shuttle-') || a.schema.startsWith('contact-')
    || ['shot-classes@1', 'rally-intervals@1', 'flight-estimates@1'].includes(a.schema)).map(artifact => {
    const { nodeId, schema, outcome } = artifact;
    const node = nodes.get(nodeId)!;
    const report = reports.get(nodeId);
    const inputNode = graph.edges.find(e => e.to.node === nodeId && e.to.port === 'candidates')?.from.node;
    const detector = inputNode ? nodes.get(inputNode) : node;
    const crop = detector?.params.crop;
    const timingMs = report?.timingMs;
    const base = { nodeId, schema, algorithm: node.algorithm, params: node.params, inputNode,
      crop: crop === 1 ? 'court-and-air' : crop === 0 ? 'full' : null,
      key: artifact.key, status: outcome.status, execution: report?.status, timingMs };
    if (outcome.status !== 'ok') return { ...base, reason: outcome.reason,
      ...node.contract.id === 'shuttle.refine' ? { windows: windows([], labels) } : {} };
    const value = outcome.value;
    if (schema === 'flight-estimates@1') return { ...base, flights: flightScores(value as FlightAnalysis, labels) };
    if (schema === 'rally-intervals@1') return { ...base, rallies: rallyScores(value as ActivePlayAnalysis, labels) };
    assert(Array.isArray(value), 'Expected frame or event list.');
    const rows = { rows: value.length, rowsPerSecond: timingMs && report?.status === 'complete'
      ? value.length * 1000 / timingMs : null };
    if (schema === 'shuttle-candidates@1' || schema === 'shuttle-tracks@1') {
      const evidence = schema === 'shuttle-candidates@1' ? value as ShuttleCandidateSample[] : [];
      const temporal = ['tracknet-v3', 'wasb'].includes(node.algorithm.id);
      const model = evidence.find(r => r.inference)?.inference;
      if (temporal || model) {
        // The temporal worker emits empty rows at cuts and alignment losses without invoking inference.
        assert(evidence.every(({ inference, cutBefore, offset, candidates }) => inference
          ? inference.backend === model?.backend && inference.modelSha256 === model?.modelSha256
          : !candidates.length && (cutBefore || offset === null))
          && (!model || (text(model.backend) && /^[a-f0-9]{64}$/.test(model.modelSha256))),
        'Mixed or invalid model provenance within a detector artifact.');
      }
      const inference = model ?? (temporal ? { backend: 'unknown', modelSha256: null } : undefined);
      return { ...base, ...rows, ...inference, positions: positions(value, labels),
        ...node.contract.id === 'shuttle.refine' ? { windows: windows(value, labels) } : {} };
    }
    return { ...base, ...rows, events: events(value, labels, schema === 'shot-classes@1') };
  });
  return { schemaVersion: 1, source, runId: run.id, sourceCodeSha256: run.provenance?.sourceCodeSha256, rules,
    session: labels.session, split: labels.split, view: labels.view, review: labels.review, artifacts };
}
