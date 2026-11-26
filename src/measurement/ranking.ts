import { METRIC_VERSION, RANKING_VERSION, SENSITIVITY_VERSION } from './contracts';
import type { Measurement, QualityIssue, RankedResult, ShotReview } from './contracts';

function compareIds(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function currentReviews(reviews: readonly ShotReview[]): readonly ShotReview[] {
  const latestById = new Map<string, ShotReview[]>();
  for (const review of reviews) {
    const { id, revision } = review.candidate;
    const latest = latestById.get(id);
    if (!latest || revision > latest[0].candidate.revision) {
      latestById.set(id, [review]);
    } else if (revision === latest[0].candidate.revision) {
      latest.push(review);
    }
  }
  return [...latestById].sort(([left], [right]) => compareIds(left, right)).map(([, entries]) => {
    const [latest] = entries;
    if (entries.length === 1 || entries.slice(1).every((entry) => JSON.stringify(entry) === JSON.stringify(latest))) {
      return latest;
    }
    return {
      candidate: { ...latest.candidate, reviewState: 'unfinished' },
      measurement: null,
      issues: [{
        stage: 'tracking', code: 'conflicting-candidate-revision', severity: 'blocking',
        message: 'Review the candidate again to resolve conflicting marks.',
      }],
    };
  });
}

function currentMeasurement({ candidate, measurement, issues }: ShotReview): Measurement | null {
  if (!measurement || candidate.reviewState !== 'reviewed' ||
      issues.some(({ severity }) => severity === 'blocking')) {
    return null;
  }
  const isCurrent = measurement.metricVersion === METRIC_VERSION &&
    measurement.sensitivityVersion === SENSITIVITY_VERSION &&
    measurement.candidateId === candidate.id &&
    measurement.candidateRevision === candidate.revision &&
    measurement.sourceSha256 === candidate.sourceSha256 &&
    measurement.calibrationId === candidate.calibrationId &&
    measurement.calibrationRevision === candidate.calibrationRevision &&
    Number.isFinite(measurement.impactUs) &&
    Number.isFinite(measurement.upperKmh) &&
    measurement.lowerKmh >= 0 &&
    measurement.nominalKmh > 0 &&
    measurement.lowerKmh <= measurement.nominalKmh &&
    measurement.nominalKmh <= measurement.upperKmh;
  return isCurrent ? measurement : null;
}

function compareMeasurements(left: Measurement, right: Measurement): number {
  return right.nominalKmh - left.nominalKmh ||
    left.impactUs - right.impactUs ||
    compareIds(left.candidateId, right.candidateId);
}

export function rankShots(reviews: readonly ShotReview[]): RankedResult {
  const candidates = currentReviews(reviews);
  const eligible: Measurement[] = [];
  const issues: QualityIssue[] = [];
  let unfinishedCount = 0;
  for (const review of candidates) {
    issues.push(...review.issues);
    if (review.candidate.reviewState === 'unfinished') {
      unfinishedCount += 1;
    }
    const measurement = currentMeasurement(review);
    if (measurement) {
      eligible.push(measurement);
    }
  }
  const base = {
    rankingVersion: RANKING_VERSION,
    inputRevisions: candidates.map(({ candidate }) => ({
      candidateId: candidate.id,
      revision: candidate.revision,
    })),
    reviewedCount: candidates.length - unfinishedCount,
    unfinishedCount,
    issues,
  } as const;
  const [first] = eligible;
  const differingDepth = first && eligible.some(({ depth }) => depth !== first.depth);
  const mismatched = first && candidates.some(({ candidate }) =>
    candidate.sourceSha256 !== first.sourceSha256 ||
    candidate.calibrationId !== first.calibrationId ||
    candidate.calibrationRevision !== first.calibrationRevision);
  if (!first || mismatched || differingDepth) {
    if (mismatched || differingDepth) {
      issues.push({
        stage: 'geometry', code: 'incompatible-measurements', severity: 'blocking',
        message: 'Use the same current calibration and depth assumptions when comparing shots.',
      });
    }
    return {
      ...base,
      state: 'none', measurableCount: 0, sortedIds: [], winnerId: null, unresolvedIds: [],
      replay: null, replayCandidateId: null,
    };
  }

  eligible.sort(compareMeasurements);
  const [leader, ...contenders] = eligible;
  const unresolved = contenders.filter((contender) =>
    leader.lowerKmh <= contender.upperKmh ||
    contender.nominalKmh >= leader.nominalKmh * 0.97);
  return {
    ...base,
    state: unresolved.length ? 'close' : contenders.length ? 'winner' : 'single',
    measurableCount: eligible.length,
    sortedIds: eligible.map(({ candidateId }) => candidateId),
    winnerId: unresolved.length ? null : leader.candidateId,
    unresolvedIds: unresolved.length ? [leader, ...unresolved].map(({ candidateId }) => candidateId) : [],
    replay: leader.replay,
    replayCandidateId: leader.candidateId,
  };
}
