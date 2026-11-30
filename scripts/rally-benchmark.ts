interface RallyRange {
  readonly startUs: number;
  readonly endUs: number;
}

interface ContactLabel {
  readonly timeUs: number;
  readonly earliestUs: number;
  readonly latestUs: number;
  readonly kind: 'serve' | 'return';
}

interface RallyLabel extends RallyRange {
  readonly completeness: 'complete' | 'partial';
  readonly contacts: readonly ContactLabel[];
}

export interface RallyLabels {
  readonly schemaVersion: 1;
  readonly sourceSha256: string;
  readonly reviewedRanges: readonly RallyRange[];
  readonly rallies: readonly RallyLabel[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readRange(value: unknown, durationUs: number, previousEndUs: number, label: string): RallyRange {
  if (!isRecord(value) || !isTimestamp(value.startUs) || !isTimestamp(value.endUs)
    || value.startUs > value.endUs || value.endUs > durationUs || value.startUs <= previousEndUs) {
    throw new Error(`${label} must have ordered inclusive bounds on the video timeline, without overlap.`);
  }
  return { startUs: value.startUs, endUs: value.endUs };
}

function contains(range: RallyRange, startUs: number, endUs = startUs) {
  return range.startUs <= startUs && endUs <= range.endUs;
}

export function readRallyLabels(value: unknown, sourceSha256: string, durationUs: number): RallyLabels {
  if (!isRecord(value) || value.schemaVersion !== 1
    || !Array.isArray(value.reviewedRanges) || !value.reviewedRanges.length || !Array.isArray(value.rallies)) {
    throw new Error('Rally labels need schemaVersion 1, a source hash, reviewed ranges and a list of rallies.');
  }
  if (value.sourceSha256 !== sourceSha256) throw new Error('Rally labels do not match the recording SHA-256.');

  const reviewedRanges: RallyRange[] = [];
  for (const [index, entry] of value.reviewedRanges.entries()) {
    reviewedRanges.push(readRange(entry, durationUs, reviewedRanges.at(-1)?.endUs ?? -1, `Reviewed range ${index + 1}`));
  }
  const rallies: RallyLabel[] = [];
  for (const [index, entry] of value.rallies.entries()) {
    const label = `Rally ${index + 1}`;
    const range = readRange(entry, durationUs, rallies.at(-1)?.endUs ?? -1, label);
    if (!isRecord(entry) || (entry.completeness !== 'complete' && entry.completeness !== 'partial')
      || !Array.isArray(entry.contacts) || !reviewedRanges.some((reviewed) =>
        reviewed.startUs <= range.endUs && reviewed.endUs >= range.startUs)
      || (entry.completeness === 'complete' && !reviewedRanges.some((reviewed) =>
        contains(reviewed, range.startUs, range.endUs)))) {
      throw new Error(`${label} needs contacts, completeness and reviewed coverage for its supported play.`);
    }
    const contacts: ContactLabel[] = [];
    for (const contact of entry.contacts) {
      const { timeUs, earliestUs, latestUs, kind } = isRecord(contact) ? contact : {};
      if (!isTimestamp(timeUs) || !isTimestamp(earliestUs) || !isTimestamp(latestUs)
        || (kind !== 'serve' && kind !== 'return') || timeUs < earliestUs || timeUs > latestUs
        || !contains(range, timeUs) || !reviewedRanges.some((reviewed) => contains(reviewed, earliestUs, latestUs))
        || timeUs <= (contacts.at(-1)?.timeUs ?? -1)) {
        throw new Error(`${label} has an invalid, unreviewed or out-of-order contact.`);
      }
      if (kind === 'serve' && (contacts.length > 0 || timeUs !== range.startUs)) {
        throw new Error(`${label} can only have a serve at its start.`);
      }
      contacts.push({ timeUs, earliestUs, latestUs, kind });
    }
    if (entry.completeness === 'complete' && contacts[0]?.kind !== 'serve') {
      throw new Error(`${label} is complete and needs a serve at its start.`);
    }
    rallies.push({ ...range, completeness: entry.completeness, contacts });
  }
  return { schemaVersion: 1, sourceSha256, reviewedRanges, rallies };
}

interface StrokeMatch {
  readonly referenceTimeUs: number;
  readonly detectedTimeUs: number;
}

interface MatchChain extends StrokeMatch {
  readonly count: number;
  readonly errorUs: number;
  readonly previous?: MatchChain;
}

function better(left: MatchChain | undefined, right: MatchChain): MatchChain {
  if (!left || right.count > left.count || (right.count === left.count && right.errorUs < left.errorUs)) return right;
  return left;
}

/** Optimize ordered one-to-one matches, then minimize absolute error among equally complete matches. */
export function matchContactTimes(reference: readonly number[], detected: readonly number[], toleranceUs: number): StrokeMatch[] {
  // Each tree entry stores the best chain in a prefix block of detected indices.
  // Edges outside the tolerance have no effect on the matching cost.
  const tree: (MatchChain | undefined)[] = Array(detected.length + 1);
  function prefix(end: number) {
    let best: MatchChain | undefined;
    for (let index = end; index > 0; index -= index & -index) {
      const candidate = tree[index];
      if (candidate) best = better(best, candidate);
    }
    return best;
  }

  let first = 0;
  for (const referenceTimeUs of reference) {
    while (first < detected.length && detected[first] < referenceTimeUs - toleranceUs) first++;
    // Work backwards so every prefix query sees chains from earlier reference events only.
    let end = first;
    while (end < detected.length && detected[end] <= referenceTimeUs + toleranceUs) end++;
    for (let index = end - 1; index >= first; index--) {
      const detectedTimeUs = detected[index];
      const previous = prefix(index);
      const chain: MatchChain = {
        referenceTimeUs, detectedTimeUs, previous,
        count: (previous?.count ?? 0) + 1,
        errorUs: (previous?.errorUs ?? 0) + Math.abs(detectedTimeUs - referenceTimeUs),
      };
      for (let slot = index + 1; slot < tree.length; slot += slot & -slot) {
        tree[slot] = better(tree[slot], chain);
      }
    }
  }
  const matches: StrokeMatch[] = [];
  for (let chain = prefix(detected.length); chain; chain = chain.previous) {
    matches.push({ referenceTimeUs: chain.referenceTimeUs, detectedTimeUs: chain.detectedTimeUs });
  }
  return matches.reverse();
}

function median(sorted: readonly number[]) {
  const left = sorted[Math.floor((sorted.length - 1) / 2)];
  const right = sorted[Math.floor(sorted.length / 2)];
  return sorted.length ? (left + right) / 2 : null;
}

function clipRange(left: RallyRange, right: RallyRange): RallyRange | null {
  const startUs = Math.max(left.startUs, right.startUs);
  const endUs = Math.min(left.endUs, right.endUs);
  return startUs <= endUs ? { startUs, endUs } : null;
}

function totalDuration(ranges: readonly RallyRange[]) {
  return ranges.reduce((total, { startUs, endUs }) => total + endUs - startUs, 0);
}

export function compareRallyContacts(
  labels: RallyLabels, detected: readonly number[], window: RallyRange, toleranceUs: number,
) {
  const ranges = labels.reviewedRanges.flatMap((range) => clipRange(range, window) ?? []);
  if (!ranges.length) throw new Error('The evaluation window does not intersect the reviewed ranges.');
  const referenceLabels = labels.rallies.flatMap(({ contacts }) =>
    contacts.filter(({ timeUs }) => contains(window, timeUs)));
  const reference = referenceLabels.map(({ timeUs }) => timeUs);
  const inWindow = detected.filter((timeUs) => contains(window, timeUs));
  const evaluated = inWindow.filter((timeUs) => ranges.some((range) => contains(range, timeUs)));
  const matchPairs = ranges.flatMap((range) =>
    matchContactTimes(reference.filter((timeUs) => contains(range, timeUs)),
      evaluated.filter((timeUs) => contains(range, timeUs)), toleranceUs));
  const matchedReferences = new Map(matchPairs.map(({ detectedTimeUs, referenceTimeUs }) => [detectedTimeUs, referenceTimeUs]));
  const matchedTimes = new Set(matchedReferences.values());
  const serveTimes = referenceLabels.filter(({ kind }) => kind === 'serve').map(({ timeUs }) => timeUs);
  const matchedServes = serveTimes.filter((timeUs) => matchedTimes.has(timeUs)).length;

  const countedTimes = evaluated.map((timeUs) => matchedReferences.get(timeUs) ?? timeUs);
  const rallies = labels.rallies.flatMap((rally) => {
    const supported = ranges.flatMap((range) => clipRange(range, rally) ?? []);
    if (!supported.length) return [];
    const complete = rally.completeness === 'complete' && contains(window, rally.startUs, rally.endUs);
    const referenceCount = reference.filter((timeUs) => contains(rally, timeUs)).length;
    const detectedCount = countedTimes.filter((timeUs) => contains(rally, timeUs)).length;
    return { startUs: rally.startUs, endUs: rally.endUs, complete, referenceCount, detectedCount,
      countError: detectedCount - referenceCount };
  });

  const completeRallies = rallies.filter(({ complete }) => complete);
  const reviewedUs = totalDuration(ranges);
  const activeUs = totalDuration(ranges.flatMap((range) => labels.rallies.flatMap((rally) => clipRange(range, rally) ?? [])));
  const deadUs = reviewedUs - activeUs;
  const betweenRallyDetections = countedTimes.filter((timeUs) => !labels.rallies.some((rally) => contains(rally, timeUs))).length;
  const offsets = matchPairs.map(({ detectedTimeUs, referenceTimeUs }) => detectedTimeUs - referenceTimeUs).sort((a, b) => a - b);
  const absolute = offsets.map(Math.abs).sort((a, b) => a - b);

  return {
    evaluatedRanges: ranges,
    detectedTimesUs: evaluated,
    matchPairs,
    metrics: {
      referenceEvents: reference.length,
      detectedEvents: evaluated.length,
      matches: matchPairs.length,
      precision: evaluated.length ? matchPairs.length / evaluated.length : null,
      recall: reference.length ? matchPairs.length / reference.length : null,
      medianSignedErrorUs: median(offsets),
      medianAbsoluteErrorUs: median(absolute),
      p90AbsoluteErrorUs: absolute[Math.ceil(0.9 * absolute.length) - 1] ?? null,
      clipCountError: evaluated.length - reference.length,
      absoluteClipCountError: Math.abs(evaluated.length - reference.length),
      referenceServes: serveTimes.length,
      matchedServes,
      serveRecall: serveTimes.length ? matchedServes / serveTimes.length : null,
      completeRallies: completeRallies.length,
      exactRallyCountRate: completeRallies.length
        ? completeRallies.filter(({ countError }) => countError === 0).length / completeRallies.length : null,
      meanAbsoluteRallyCountError: completeRallies.length
        ? completeRallies.reduce((sum, { countError }) => sum + Math.abs(countError), 0) / completeRallies.length : null,
      reviewedUs, deadUs, betweenRallyDetections,
      falseDetectionsPerDeadMinute: deadUs ? betweenRallyDetections * 60_000_000 / deadUs : null,
      unreviewedDetections: inWindow.length - evaluated.length,
    },
    rallies,
  };
}
