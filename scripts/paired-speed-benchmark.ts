interface Reference {
  readonly kmh: number;
  readonly uncertaintyKmh: number;
}

interface Estimate {
  readonly nominalKmh: number;
  readonly lowerKmh: number;
  readonly upperKmh: number;
}

interface Attempt {
  readonly sourceSha256: string;
  readonly impactPresentationUs: number;
  readonly session: string;
  readonly reference: Reference | null;
  readonly estimate: Estimate | null;
  readonly controlReason: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readReference(value: unknown, label: string): Reference | null {
  if (value === null) return null;
  if (!isRecord(value) || !finite(value.kmh) || value.kmh <= 0
    || !finite(value.uncertaintyKmh) || value.uncertaintyKmh < 0 || value.uncertaintyKmh >= value.kmh) {
    throw new Error(`${label} needs a positive independent reference speed and its absolute uncertainty in km/h.`);
  }
  return { kmh: value.kmh, uncertaintyKmh: value.uncertaintyKmh };
}

function readEstimate(value: unknown, sourceSha256: string, label: string, metricVersion: string): Estimate | null {
  if (value === null) return null;
  if (!isRecord(value) || value.metricVersion !== metricVersion || value.sourceSha256 !== sourceSha256
    || !finite(value.nominalKmh) || value.nominalKmh <= 0 || !finite(value.lowerKmh) || !finite(value.upperKmh)
    || value.lowerKmh < 0 || value.lowerKmh > value.nominalKmh || value.upperKmh < value.nominalKmh) {
    throw new Error(`${label} estimate needs the same source and metric version with ordered finite speed bounds.`);
  }
  return { nominalKmh: value.nominalKmh, lowerKmh: value.lowerKmh, upperKmh: value.upperKmh };
}

function readAttempts(values: readonly unknown[], metricVersion: string): Attempt[] {
  const seen = new Set<string>();
  return values.map((value, position) => {
    const label = `Attempt ${position + 1}`;
    if (!isRecord(value) || typeof value.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.sourceSha256)
      || !finite(value.impactPresentationUs) || !Number.isSafeInteger(value.impactPresentationUs) || value.impactPresentationUs < 0
      || typeof value.session !== 'string' || !value.session.trim()) {
      throw new Error(`${label} needs a source SHA-256, presentation timestamp and session identifier.`);
    }
    const { sourceSha256, impactPresentationUs, session } = value;
    const key = `${sourceSha256}:${impactPresentationUs}`;
    if (seen.has(key)) throw new Error(`${label} duplicates a source contact.`);
    seen.add(key);
    const reference = readReference(value.reference, label);
    const controlReason = typeof value.controlReason === 'string' && value.controlReason.trim() ? value.controlReason : null;
    if (!reference && !controlReason) throw new Error(`${label} needs an independent reference or an invalid-control reason.`);
    if (reference && controlReason) throw new Error(`${label} cannot be both a paired measurement and an invalid control.`);
    return { sourceSha256, impactPresentationUs, session, reference, estimate: readEstimate(value.estimate, sourceSha256, label, metricVersion),
      controlReason };
  });
}

function mean(values: readonly number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function median(sorted: readonly number[]) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : null;
}

export function benchmarkPairedSpeed(input: unknown, metricVersion: string) {
  if (!isRecord(input) || input.schemaVersion !== 1 || input.metricVersion !== metricVersion
    || typeof input.recordingSetup !== 'string' || !input.recordingSetup.trim()
    || !Array.isArray(input.attempts) || !input.attempts.length) {
    throw new Error('Use schemaVersion 1, the cork 15–45 ms metric version, one recording setup and its paired attempts.');
  }
  const attempts = readAttempts(input.attempts, metricVersion);
  const eligible = attempts.filter(({ reference }) => reference !== null);
  const invalidControls = attempts.filter(({ controlReason }) => controlReason !== null);
  const falseMeasurements = invalidControls.filter(({ estimate }) => estimate !== null).length;
  const pairs = eligible.flatMap(({ reference, estimate, sourceSha256, impactPresentationUs }) => {
    if (!reference || !estimate) return [];
    const { nominalKmh, lowerKmh, upperKmh } = estimate;
    const signedErrorKmh = nominalKmh - reference.kmh;
    return [{
      sourceSha256, impactPresentationUs, reference, estimate, signedErrorKmh,
      signedErrorPercent: 100 * signedErrorKmh / reference.kmh,
      sensitivityPercent: 100 * Math.max(nominalKmh - lowerKmh, upperKmh - nominalKmh) / nominalKmh,
      referenceInsideBounds: lowerKmh <= reference.kmh && reference.kmh <= upperKmh,
      overlapsReferenceBounds: lowerKmh <= reference.kmh + reference.uncertaintyKmh &&
        reference.kmh - reference.uncertaintyKmh <= upperKmh,
    }];
  });

  const measuredFraction = eligible.length ? pairs.length / eligible.length : null;
  const absolutePercent = pairs.map(({ signedErrorPercent }) => Math.abs(signedErrorPercent)).sort((a, b) => a - b);
  const signedBiasPercent = mean(pairs.map(({ signedErrorPercent }) => signedErrorPercent));
  const medianAbsoluteErrorPercent = median(absolutePercent);
  const p90AbsoluteErrorPercent = absolutePercent[Math.ceil(absolutePercent.length * 0.9) - 1] ?? null;
  const bandsWiderThanTarget = pairs.filter(({ sensitivityPercent }) => sensitivityPercent > 15).length;
  const sessions = new Set(eligible.map(({ session }) => session)).size;
  const gates = {
    sample: eligible.length >= 50 && sessions >= 2,
    coverage: measuredFraction !== null && measuredFraction >= 0.8,
    error: medianAbsoluteErrorPercent !== null && medianAbsoluteErrorPercent <= 10
      && p90AbsoluteErrorPercent !== null && p90AbsoluteErrorPercent <= 20
      && signedBiasPercent !== null && Math.abs(signedBiasPercent) <= 5,
    uncertainty: pairs.length > 0 && bandsWiderThanTarget === 0,
    invalidControls: invalidControls.length > 0 && falseMeasurements === 0,
  };
  return {
    schemaVersion: 1,
    metricVersion,
    recordingSetup: input.recordingSetup,
    eligibleAttempts: eligible.length, sessions, measured: pairs.length, measuredFraction,
    invalidControls: invalidControls.length, falseMeasurements,
    abstentions: eligible.flatMap(({ sourceSha256, impactPresentationUs, estimate }) =>
      estimate ? [] : [{ sourceSha256, impactPresentationUs }]),
    controls: invalidControls.map(({ sourceSha256, impactPresentationUs, controlReason, estimate }) =>
      ({ sourceSha256, impactPresentationUs, reason: controlReason, producedSpeed: estimate !== null })),
    meanAbsoluteErrorKmh: mean(pairs.map(({ signedErrorKmh }) => Math.abs(signedErrorKmh))),
    signedBiasKmh: mean(pairs.map(({ signedErrorKmh }) => signedErrorKmh)), signedBiasPercent,
    medianAbsoluteErrorPercent, p90AbsoluteErrorPercent, bandsWiderThanTarget,
    referenceContainment: mean(pairs.map(({ referenceInsideBounds }) => Number(referenceInsideBounds))),
    referenceUncertaintyOverlap: mean(pairs.map(({ overlapsReferenceBounds }) => Number(overlapsReferenceBounds))),
    gates, passesPilotThresholds: Object.values(gates).every(Boolean), pairs,
  };
}
