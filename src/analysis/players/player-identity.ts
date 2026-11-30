import { distance, type Point } from '../../geometry/projective';

export interface PlayerAppearance {
  readonly shirt: readonly [number, number, number] | null;
  readonly shirtTexture?: number | null;
  readonly legDarkness?: number | null;
  readonly standingScale?: number | null;
}

export interface IdentityObservation extends PlayerAppearance {
  readonly groundM: Point;
  readonly timeUs: number;
  readonly segment: number;
  readonly confidence: number;
}

interface IdentityMark extends Pick<IdentityObservation, 'groundM' | 'timeUs' | 'segment'> {
  readonly breakBefore: boolean;
}

interface IdentityProfile extends PlayerAppearance {
  readonly legHistory: readonly number[];
  readonly scaleHistory: readonly number[];
  readonly textureHistory: readonly number[];
}

export interface IdentityTrack {
  readonly id: string;
  readonly latest: IdentityMark;
  readonly earlier?: IdentityMark;
  readonly needsBreak: boolean;
}

export type IdentityMatch =
  | { readonly status: 'matched'; readonly observationIndex: number }
  | { readonly status: 'unmatched' | 'ambiguous' };

export interface PlayerIdentityMatcher {
  /** Each result corresponds to a track in input order. Use each observation at most once. */
  match(tracks: readonly IdentityTrack[], observations: readonly IdentityObservation[]): readonly IdentityMatch[];
  /** Receive appearance evidence only after track assembly accepts an isolated observation. */
  recordAppearance(id: string, observation: IdentityObservation): void;
}

interface AppearanceCueTuning {
  readonly profileSeparation: number;
  readonly noiseMargin: number;
  readonly weight: number;
  readonly reentryTolerance: number;
  readonly reentryAdvantage: number;
}

export const defaultPlayerIdentityTuning = {
  unmatchedCost: 0.94,
  ambiguityMargin: 0.16,
  confidenceWeight: 0.12,
  missingShirtGap: 0.10,
  shirtWeight: 1.25,
  staleAfterSeconds: 1.25,
  staleShirtGap: 0.23,
  staleTravelM: 1.1,
  agePenaltyAfterSeconds: 0.45,
  agePenaltyPerSecond: 0.7,
  maxAgePenalty: 0.34,
  maxVelocityHistoryUs: 350_000,
  predictWithinSeconds: 0.55,
  maxPredictionSteps: 1.5,
  velocityWeight: 0.85,
  maxTravelM: 4.2,
  positionSlackM: 0.55,
  travelRateMps: 5.5,
  legwear: {
    profileSeparation: 0.075, noiseMargin: 0.035, weight: 7,
    reentryTolerance: 0.12, reentryAdvantage: 0.065, maxExtraDarknessAtCut: 0.13,
  },
  scale: {
    profileSeparation: 0.04, noiseMargin: 0.025, weight: 4,
    reentryTolerance: 0.085, reentryAdvantage: 0.025, reentryWeight: 12,
    crouchAllowance: 0.07, unknownWeight: 0.35, unknownRange: 0.08, knownWeight: 3, knownAllowance: 0.06,
  },
  texture: {
    profileSeparation: 0.065, noiseMargin: 0.035, weight: 4,
    reentryTolerance: 0.08, reentryAdvantage: 0.055,
  },
  cutShirtTolerance: 0.36,
  cutShirtAdvantage: 0.15,
  freshTeammateWithinUs: 350_000,
  freshTeammateRadiusM: 1.2,
  profile: {
    minConfidence: 0.42,
    shirtUpdateWeight: 0.12,
    legWindow: 21,
    minLegSamples: 5,
    scaleWindow: 72,
    minScaleSamples: 4,
    standingScaleQuantile: 0.8,
    textureWindow: 36,
    minTextureSamples: 8,
  },
};

export type PlayerIdentityTuning = Readonly<typeof defaultPlayerIdentityTuning>;

const emptyIdentityProfile: IdentityProfile = {
  shirt: null, legDarkness: null, standingScale: null, legHistory: [], scaleHistory: [], textureHistory: [],
};

function quantile(values: readonly number[], fraction: number): number {
  return [...values].sort((left, right) => left - right)[Math.floor(fraction * values.length)];
}

function updateHistory(history: readonly number[], value: number | null | undefined, limit: number): readonly number[] {
  return value != null && Number.isFinite(value) ? [...history.slice(1 - limit), value] : history;
}

function recordIdentityAppearance(
  profile: IdentityProfile, observation: IdentityObservation, profileTuning: PlayerIdentityTuning['profile'],
): IdentityProfile {
  if (observation.confidence < profileTuning.minConfidence) return profile;
  const { shirt } = observation;
  const oldShirt = profile.shirt;
  const weight = profileTuning.shirtUpdateWeight;
  const blended = shirt && oldShirt ? [
    (1 - weight) * oldShirt[0] + weight * shirt[0],
    (1 - weight) * oldShirt[1] + weight * shirt[1],
    (1 - weight) * oldShirt[2] + weight * shirt[2],
  ] as const : shirt ?? oldShirt;
  const legHistory = updateHistory(profile.legHistory, observation.legDarkness, profileTuning.legWindow);
  const scaleHistory = updateHistory(profile.scaleHistory, observation.standingScale, profileTuning.scaleWindow);
  const textureHistory = updateHistory(profile.textureHistory, observation.shirtTexture, profileTuning.textureWindow);
  return {
    shirt: blended, legHistory, scaleHistory, textureHistory,
    legDarkness: legHistory.length >= profileTuning.minLegSamples ? quantile(legHistory, 0.5) : null,
    standingScale: scaleHistory.length >= profileTuning.minScaleSamples
      ? quantile(scaleHistory, profileTuning.standingScaleQuantile) : null,
    shirtTexture: textureHistory.length >= profileTuning.minTextureSamples ? quantile(textureHistory, 0.5) : null,
  };
}

function shirtGap(left: PlayerAppearance['shirt'], right: PlayerAppearance['shirt']): number | null {
  return left && right ? Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]) : null;
}

function relativeGap(ours: number, theirs: number, observed: number): number {
  return Math.abs(observed - ours) - Math.abs(observed - theirs);
}

function scalarPenalty(
  ours: number | null | undefined, theirs: number | null | undefined, observed: number | null | undefined,
  tuning: AppearanceCueTuning, weight = tuning.weight,
): number {
  if (ours == null || theirs == null || observed == null || Math.abs(ours - theirs) < tuning.profileSeparation) return 0;
  return weight * Math.max(0, relativeGap(ours, theirs, observed) - tuning.noiseMargin);
}

function scalePenalty(
  ours: IdentityProfile, theirs: IdentityProfile | undefined, observed: PlayerAppearance,
  afterCut: boolean, tuning: PlayerIdentityTuning['scale'],
): number {
  const first = ours.standingScale;
  const second = theirs?.standingScale;
  const scale = observed.standingScale;
  if (scale == null || !theirs) return 0;
  if (first == null) return second == null ? 0 :
    tuning.unknownWeight * Math.max(0, 1 - Math.abs(scale - second) / tuning.unknownRange);
  if (second == null) return tuning.knownWeight * Math.max(0, Math.abs(scale - first) - tuning.knownAllowance);
  if (scale < Math.min(first, second) - tuning.crouchAllowance) return 0;
  return scalarPenalty(first, second, scale, tuning, afterCut ? tuning.reentryWeight : tuning.weight);
}

function cuePreference(
  ours: number | null | undefined, theirs: number | null | undefined, value: number | null | undefined,
  { reentryTolerance, reentryAdvantage }: AppearanceCueTuning,
): 'ours' | 'theirs' | null {
  if (ours == null || theirs == null || value == null) return null;
  const gap = relativeGap(ours, theirs, value);
  if (gap <= -reentryAdvantage && Math.abs(value - ours) <= reentryTolerance) return 'ours';
  if (gap >= reentryAdvantage && Math.abs(value - theirs) <= reentryTolerance) return 'theirs';
  return null;
}

function appearanceSupportsReentry(
  ours: IdentityProfile, theirs: IdentityProfile | undefined, observation: IdentityObservation,
  colorGap: number | null, nearTeammate: boolean, tuning: PlayerIdentityTuning,
): boolean {
  // A hard cut breaks spatial continuity. The match needs evidence specific to this player.
  if (!theirs || (colorGap !== null && colorGap > tuning.cutShirtTolerance)) return false;
  if (observation.legDarkness != null && ours.legDarkness != null &&
    observation.legDarkness - ours.legDarkness > tuning.legwear.maxExtraDarknessAtCut) return false;
  const otherShirtGap = shirtGap(theirs.shirt, observation.shirt);
  const legs = cuePreference(ours.legDarkness, theirs.legDarkness, observation.legDarkness, tuning.legwear);
  const scale = cuePreference(ours.standingScale, theirs.standingScale, observation.standingScale, tuning.scale);
  const texture = cuePreference(ours.shirtTexture, theirs.shirtTexture, observation.shirtTexture, tuning.texture);
  if (legs === 'theirs' || (legs !== 'ours' && (scale === 'theirs' || texture === 'theirs'))) return false;
  // A returning player needs stronger evidence to claim a position near a teammate already tracked in this segment.
  if (nearTeammate) return legs === 'ours' || (scale === 'ours' && texture === 'ours');
  return legs === 'ours' || scale === 'ours' || texture === 'ours' ||
    (colorGap !== null && otherShirtGap !== null && otherShirtGap - colorGap >= tuning.cutShirtAdvantage);
}

function matchCost(
  track: IdentityTrack, appearance: IdentityProfile, teammate: IdentityTrack | undefined, otherAppearance: IdentityProfile | undefined,
  observation: IdentityObservation, tuning: PlayerIdentityTuning,
): number {
  const previous = track.latest;
  const colorGap = shirtGap(appearance.shirt, observation.shirt);
  const afterCut = previous.segment !== observation.segment;
  const teammateLatest = teammate?.latest;
  let motion = 0;
  if (afterCut) {
    const nearTeammate = teammateLatest?.segment === observation.segment &&
      observation.timeUs - teammateLatest.timeUs <= tuning.freshTeammateWithinUs &&
      distance(teammateLatest.groundM, observation.groundM) < tuning.freshTeammateRadiusM;
    if (!appearanceSupportsReentry(appearance, otherAppearance, observation, colorGap, nearTeammate, tuning)) return Infinity;
  } else {
    const age = (observation.timeUs - previous.timeUs) / 1_000_000;
    const traveled = distance(previous.groundM, observation.groundM);
    const tolerance = Math.min(tuning.maxTravelM, tuning.positionSlackM + tuning.travelRateMps * age);
    if (traveled > tolerance || (age > tuning.staleAfterSeconds && traveled > tuning.staleTravelM &&
      (colorGap === null || colorGap > tuning.staleShirtGap))) return Infinity;
    const earlier = track.earlier;
    const elapsedUs = earlier ? previous.timeUs - earlier.timeUs : 0;
    const steps = !track.needsBreak && !previous.breakBefore && elapsedUs > 0 &&
      elapsedUs <= tuning.maxVelocityHistoryUs && age < tuning.predictWithinSeconds
      ? Math.min(tuning.maxPredictionSteps, age * 1_000_000 / elapsedUs) * tuning.velocityWeight : 0;
    const predicted = earlier && steps > 0 ? {
      x: previous.groundM.x + (previous.groundM.x - earlier.groundM.x) * steps,
      y: previous.groundM.y + (previous.groundM.y - earlier.groundM.y) * steps,
    } : previous.groundM;
    // A wide search radius must not make a stale track cheaper than a continuous one.
    const teammateLead = teammateLatest?.segment === observation.segment
      ? (teammateLatest.timeUs - previous.timeUs) / 1_000_000 : 0;
    const agePenalty = Math.min(tuning.maxAgePenalty, Math.max(0, teammateLead - tuning.agePenaltyAfterSeconds) * tuning.agePenaltyPerSecond);
    motion = distance(predicted, observation.groundM) / tolerance + agePenalty;
  }
  return motion + (colorGap ?? tuning.missingShirtGap) * tuning.shirtWeight +
    scalarPenalty(appearance.legDarkness, otherAppearance?.legDarkness, observation.legDarkness, tuning.legwear) +
    scalarPenalty(appearance.shirtTexture, otherAppearance?.shirtTexture, observation.shirtTexture, tuning.texture) +
    scalePenalty(appearance, otherAppearance, observation, afterCut, tuning.scale) +
    (1 - observation.confidence) * tuning.confidenceWeight;
}

export function createPlayerIdentityMatcher(tuning: PlayerIdentityTuning = defaultPlayerIdentityTuning): PlayerIdentityMatcher {
  const profiles = new Map<string, IdentityProfile>();
  const getProfile = (id: string) => profiles.get(id) ?? emptyIdentityProfile;
  function match(tracks: readonly IdentityTrack[], observations: readonly IdentityObservation[]): readonly IdentityMatch[] {
    const costs = tracks.map((track, index) => {
      const appearance = getProfile(track.id);
      const teammate = tracks[1 - index];
      const otherAppearance = teammate && getProfile(teammate.id);
      return observations.map((mark) => matchCost(track, appearance, teammate, otherAppearance, mark, tuning));
    });
    const options: { selected: number[]; score: number }[] = [];
    function search(selected: number[], score: number) {
      if (selected.length === tracks.length) {
        options.push({ selected, score });
        return;
      }
      search([...selected, -1], score + tuning.unmatchedCost);
      for (const [index, cost] of costs[selected.length].entries()) {
        if (cost < tuning.unmatchedCost && !selected.includes(index)) search([...selected, index], score + cost);
      }
    }
    search([], 0);

    options.sort((left, right) => left.score - right.score);
    const [best, ...alternatives] = options;
    const ambiguous = new Set<number>();
    for (const alternative of alternatives) {
      if (alternative.score - best.score > tuning.ambiguityMargin) break;
      for (const [index, selected] of best.selected.entries()) {
        if (selected < 0) continue;
        if (alternative.selected[1 - index] === selected) {
          ambiguous.add(index);
          ambiguous.add(1 - index);
        }
        const alternate = alternative.selected[index];
        if (alternate >= 0 && alternate !== selected) {
          ambiguous.add(index);
        }
      }
    }
    return best.selected.map((observationIndex, index) => ambiguous.has(index) ? { status: 'ambiguous' } :
      observationIndex < 0 ? { status: 'unmatched' } : { status: 'matched', observationIndex });
  }
  return {
    match,
    recordAppearance(id, observation) {
      profiles.set(id, recordIdentityAppearance(getProfile(id), observation, tuning.profile));
    },
  };
}
