export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Quad<T> = readonly [T, T, T, T];

export type Matrix3 = readonly [number, number, number, number, number, number, number, number, number];

export interface QualityIssue {
  readonly code: string;
  readonly stage: 'timing' | 'decoder' | 'image' | 'impact' | 'geometry' | 'tracking';
  readonly severity: 'warning' | 'blocking';
  readonly message: string;
  readonly frameId?: string;
  readonly segmentId?: string;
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

export interface IndexedFrame extends SourceSample {
  readonly id: string;
  readonly captureUs: number | null;
  readonly segmentId: string | null;
  readonly issues: readonly QualityIssue[];
}

export interface LineProbe {
  readonly x: number;
  readonly y: number;
  readonly side: number;
}

export interface CourtAlignment {
  readonly width: number;
  readonly height: number;
  readonly along: readonly LineProbe[];
  readonly across: readonly LineProbe[];
  readonly darkMarkings?: true;
}

export type AutomaticCourtResult =
  | { readonly status: 'detected'; readonly corners: Quad<Point>; readonly lines: readonly (readonly [Point, Point])[];
    readonly alignment?: CourtAlignment;
    /** Observed net floor position in metres along the fitted court's length. */
    readonly netY?: number;
    /** Left base, left top, right top, and right base in image pixels. */
    readonly net?: Quad<Point> }
  | { readonly status: 'unavailable'; readonly reason: 'insufficient-evidence' | 'ambiguous-court' };

export interface PlayerAppearance {
  readonly shirt: readonly [number, number, number] | null;
  readonly shirtTexture?: number | null;
  readonly legDarkness?: number | null;
  readonly standingScale?: number | null;
}

export interface ProjectedMark {
  readonly time: number;
  readonly pointPx: Point | null;
  readonly pointM: Point | null;
  readonly headPx?: Point;
  readonly breakBefore?: boolean;
}

export interface TrackEdge {
  readonly fromTime: number;
  readonly toTime: number;
  readonly from: Point;
  readonly to: Point;
  readonly heads?: readonly [Point, Point];
  readonly distanceM: number;
  readonly earlierDistanceM: number;
  readonly earlierTimeUs: number;
}

export interface PlayerTrack {
  readonly id: string;
  readonly name: string;
  readonly marks: readonly ProjectedMark[];
  readonly edges: readonly TrackEdge[];
}

export interface CourtTracks {
  readonly toSource: Matrix3 | null;
  readonly tracks: readonly PlayerTrack[];
}

export interface PlayerDetection extends PlayerAppearance {
  readonly groundPx: Point;
  readonly headPx?: Point;
  readonly confidence: number;
}

export interface TrackedPlayers {
  readonly status: 'tracked';
  readonly tracks: CourtTracks;
  readonly startUs: number;
  readonly endUs: number;
}

export type AutomaticPlayersResult =
  | TrackedPlayers
  | { readonly status: 'unavailable'; readonly reason: 'insufficient-evidence' | 'model-unavailable' };

export interface PlayerTrackingProgress {
  readonly fraction: number;
  readonly preview?: TrackedPlayers;
}

export interface ContactEvent {
  readonly timeUs: number;
  readonly earliestUs: number;
  readonly latestUs: number;
  readonly frameId: string;
  readonly kind: 'serve' | 'return';
  readonly side: 'near' | 'far' | null;
  readonly confidence: 'high' | 'medium';
  readonly evidence: readonly string[];
}

export interface ContactAnalysis {
  readonly qualification: 'development' | 'qualified';
  readonly reviewedThroughUs: number | null;
  readonly complete: boolean;
  readonly partialFromUs: number | null;
  readonly events: readonly ContactEvent[];
}

export interface RallyBoundary {
  readonly timeUs: number;
  readonly frameId: string | null;
  readonly confidence: 'high' | 'medium' | 'low' | 'missing';
  readonly evidence: readonly string[];
}

export interface ActivePlayGap {
  readonly startUs: number;
  readonly endUs: number;
  readonly reason: string;
}

export interface DetectedRally {
  readonly start: RallyBoundary;
  readonly end: RallyBoundary;
  readonly durationSeconds: number;
  readonly realDurationSeconds: number | null;
  readonly completeness: 'complete' | 'partial';
  readonly gaps: readonly ActivePlayGap[];
}

export interface ActivePlayAnalysis {
  readonly shuttle?: readonly import('./ports.js').ShuttleTrackSample[];
  readonly schemaVersion: 1;
  readonly intervals: readonly DetectedRally[];
  readonly gaps: readonly ActivePlayGap[];
  readonly reviewedThroughUs: number | null;
  readonly complete: boolean;
  readonly timeBasis: 'presentation-assumed-real-time' | 'retiming-suspected' | 'presentation-only';
  readonly unavailableReason?: string;
  readonly contacts?: ContactAnalysis;
}
