import { METRIC_VERSION } from '../src/measurement/contracts.ts';
import { benchmarkPairedSpeed } from './paired-speed-benchmark.ts';

interface Entry {
  impactPresentationUs: number;
  sourceSha256: string;
  session: string;
  reference: { kmh: number; uncertaintyKmh: number } | null;
  estimate: {
    nominalKmh: number;
    lowerKmh: number;
    upperKmh: number;
    calibrationId?: string;
    calibrationRevision?: number;
    depth?: string;
  } | null;
}

function first(rows: { id: number; value: number; low: number; high: number }[]) {
  const [leader, ...rest] = rows.sort((a, b) => b.value - a.value);
  return rest.some(row => row.high >= leader.low || row.value >= .97 * leader.value) ? null : leader.id;
}

/** Same-source comparisons only. Missing estimates never let the remaining shots win by default. */
export function benchmarkFlightRankings(input: unknown) {
  // Reuse the paired benchmark's rejection of mixed metrics, duplicate events, mismatched source and invalid values.
  const speed = benchmarkPairedSpeed(input, METRIC_VERSION);
  const groups = new Map<string, Entry[]>();
  for (const attempt of (input as { attempts: Entry[] }).attempts) {
    if (!attempt.reference) continue;
    const group = groups.get(attempt.sourceSha256) ?? [];
    group.push(attempt);
    groups.set(attempt.sourceSha256, group);
  }
  let tooFewShots = 0, missingCoverage = 0, incompatible = 0;
  let correctWinners = 0, falseConfidentWinners = 0, resolvedAgainstAmbiguous = 0;
  let bothUnresolved = 0, withheldClearWinner = 0;
  const comparisons = [];
  for (const [sourceSha256, group] of groups) {
    if (group.length < 2) { tooFewShots++; continue; }
    if (group.some(row => !row.estimate)) { missingCoverage++; continue; }
    const { session, estimate } = group[0];
    if (typeof estimate?.calibrationId !== 'string' || !estimate.calibrationId.trim() ||
      typeof estimate.calibrationRevision !== 'number' || !Number.isSafeInteger(estimate.calibrationRevision) ||
      estimate.calibrationRevision < 1 || group.some(row => row.session !== session ||
        row.estimate?.depth !== 'bounded' || row.estimate.calibrationId !== estimate.calibrationId ||
        row.estimate.calibrationRevision !== estimate.calibrationRevision)) {
      incompatible++;
      continue;
    }
    const reference = first(group.map(({ reference, impactPresentationUs: id }) => ({
      id, value: reference!.kmh, low: reference!.kmh - reference!.uncertaintyKmh,
      high: reference!.kmh + reference!.uncertaintyKmh,
    })));
    const estimated = first(group.map(({ estimate, impactPresentationUs: id }) => ({
      id, value: estimate!.nominalKmh, low: estimate!.lowerKmh, high: estimate!.upperKmh,
    })));
    if (estimated === null) {
      if (reference === null) bothUnresolved++;
      else withheldClearWinner++;
    } else if (reference === estimated) correctWinners++;
    else {
      falseConfidentWinners++;
      if (reference === null) resolvedAgainstAmbiguous++;
    }
    comparisons.push({ sourceSha256, count: group.length, referenceImpactUs: reference, estimatedImpactUs: estimated });
  }
  const calls = correctWinners + falseConfidentWinners;
  return {
    recordingSetup: speed.recordingSetup, metricVersion: METRIC_VERSION, speedGates: speed.gates,
    eligibleAttempts: speed.eligibleAttempts, measured: speed.measured, sourceCount: groups.size,
    completeComparisons: comparisons.length, tooFewShots, missingCoverage, incompatible, correctWinners,
    falseConfidentWinners, resolvedAgainstAmbiguous, bothUnresolved, withheldClearWinner,
    winnerAgreementAmongCalls: calls ? correctWinners / calls : null, comparisons,
    passesRankingPilot: speed.passesPilotThresholds && correctWinners > 0 && bothUnresolved > 0 &&
      falseConfidentWinners === 0 && incompatible === 0,
  };
}
