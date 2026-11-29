import type { Matrix3, Point, Quad } from '../geometry/projective';

export type { Matrix3, Point, Quad } from '../geometry/projective';

export const SCHEMA_VERSION = 1;
export const METRIC_VERSION = 'plane-cork-15-45ms-v1';
export const SENSITIVITY_VERSION = 'bounded-perturbations-v1';
export const RANKING_VERSION = 'pairwise-separation-v1';

export type Pair<T> = readonly [T, T];

export interface QualityIssue {
  readonly code: string;
  readonly stage: 'timing' | 'decoder' | 'image' | 'impact' | 'geometry' | 'tracking';
  readonly severity: 'warning' | 'blocking';
  readonly message: string;
  readonly frameId?: string;
  readonly segmentId?: string;
}

export type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issue: QualityIssue };

export interface ClipIdentity {
  readonly sourceSha256: string;
  readonly trackId: number;
}

export interface TrackTimeBase {
  readonly numerator: number;
  readonly denominator: number;
}

export interface SourceSample {
  readonly ordinal: number;
  readonly ptsTicks: number;
  readonly dtsTicks: number;
  readonly durationTicks: number;
  readonly presentationUs: number;
  readonly sync: boolean;
  readonly exposure: 'distinct' | 'duplicate' | 'uncertain' | 'corrupt';
  readonly duplicateOfOrdinal?: number;
}

export interface CaptureSegment {
  readonly id: string;
  readonly firstOrdinal: number;
  readonly lastOrdinal: number;
  readonly ptsOriginTicks: number;
  readonly captureOriginUs: number;
  /** Capture duration divided by raw track duration. */
  readonly rateNumerator: number;
  readonly rateDenominator: number;
  /** Relative slope tolerance, in parts per million. */
  readonly tolerancePpm: number;
  readonly evidenceId: string;
}

export interface CaptureMap {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly clip: ClipIdentity;
  readonly route: 'synthetic' | 'qualified';
  readonly epoch: string;
  readonly segments: readonly CaptureSegment[];
}

export interface IndexedFrame extends SourceSample {
  readonly id: string;
  readonly captureUs: number | null;
  readonly segmentId: string | null;
  readonly issues: readonly QualityIssue[];
}

export type FrameTimeline = 'capture' | 'presentation';

export interface FrameIndex {
  readonly clip: ClipIdentity;
  readonly timeBase: TrackTimeBase;
  readonly map: CaptureMap;
  readonly frames: readonly IndexedFrame[];
}

export interface CalibrationInput {
  readonly id: string;
  readonly revision: number;
  readonly sourceSha256: string;
  readonly targetFrameId: string;
  readonly framingId: string;
  readonly cornersPx: Quad<Point>;
  readonly cornersM: Quad<Point>;
  readonly cornerRadiusPx: Quad<number>;
  readonly relativeScaleTolerance: Point;
  readonly checkLength: {
    readonly endpointsPx: Pair<Point>;
    readonly lengthM: number;
    readonly toleranceM: number;
  };
  readonly landmarksPx: readonly Point[];
}

export interface FramingCheck {
  readonly framingId: string;
  readonly nearShotPx: readonly Point[];
  readonly endPx: readonly Point[];
}

export interface Calibration {
  readonly input: CalibrationInput;
  readonly homography: Matrix3;
  readonly relativeResidual: number;
}

export interface CorkMark {
  readonly frameId: string;
  readonly pointPx: Point;
  readonly radiusPx: number;
  readonly status: 'usable' | 'excluded' | 'occluded' | 'blurred' | 'misidentified';
  readonly reason?: string;
}

export interface FlightPositionM extends Point {
  readonly radiusM: number;
}

export interface ShotCandidate {
  readonly id: string;
  readonly revision: number;
  readonly sourceSha256: string;
  readonly calibrationId: string;
  readonly calibrationRevision: number;
  readonly navigationFrameId: string;
  readonly reviewState: 'unfinished' | 'reviewed' | 'skipped';
  readonly skipReason?: string;
  readonly impact?: {
    readonly beforeFrameId: string;
    readonly afterFrameId: string;
    readonly evidence: 'contact' | 'departure' | 'ambiguous';
  };
  readonly marks: readonly CorkMark[];
  readonly framing?: FramingCheck;
  readonly plane: 'assumed' | 'out-of-plane' | 'suspect';
  readonly trackStatus: 'consistent' | 'needs-remarking';
}

/** Optional independently bounded alternatives to the nominal capture/plane model. */
export interface ShotUncertainty {
  readonly readoutOffsetsUs?: readonly Readonly<Record<string, number>>[];
  readonly alternatePlanes?: readonly Matrix3[];
}

export interface ReplayBounds {
  readonly startFrameId: string;
  readonly endFrameId: string;
}

export interface Measurement {
  readonly metricVersion: typeof METRIC_VERSION;
  readonly sensitivityVersion: typeof SENSITIVITY_VERSION;
  readonly sourceSha256: string;
  readonly candidateId: string;
  readonly candidateRevision: number;
  readonly calibrationId: string;
  readonly calibrationRevision: number;
  readonly impactUs: number;
  readonly impactBracketUs: Pair<number>;
  readonly endpointUs: Pair<number>;
  readonly endpointM: Pair<Point>;
  readonly supportingFrameIds: readonly string[];
  readonly pathM: number;
  readonly chordM: number;
  readonly nominalKmh: number;
  readonly lowerKmh: number;
  readonly upperKmh: number;
  readonly depth: 'unbounded' | 'bounded';
  readonly uncertainty: ShotUncertainty;
  readonly replay: ReplayBounds;
}

export interface ShotReview {
  readonly candidate: ShotCandidate;
  readonly measurement: Measurement | null;
  readonly issues: readonly QualityIssue[];
}

export interface RankedResult {
  readonly rankingVersion: typeof RANKING_VERSION;
  readonly inputRevisions: readonly { readonly candidateId: string; readonly revision: number }[];
  readonly state: 'winner' | 'single' | 'close' | 'none';
  readonly reviewedCount: number;
  readonly measurableCount: number;
  readonly unfinishedCount: number;
  readonly sortedIds: readonly string[];
  readonly winnerId: string | null;
  readonly unresolvedIds: readonly string[];
  readonly replay: ReplayBounds | null;
  readonly replayCandidateId: string | null;
  readonly issues: readonly QualityIssue[];
}
