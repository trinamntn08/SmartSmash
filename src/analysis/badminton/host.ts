import type {
  ActivePlayAnalysis, AutomaticCourtResult, AutomaticPlayersResult, ContactCandidateMode, ContactEvent, DetectedCourt,
  FlowOutcome, FlowProgress, FlowSource, FrameRef, IndexedFrame, PlayerDetectionSample, PlayerDetectorSettings,
  PlayerFrameEvidence, PlayerTrackingProgress, Point, Quad, ShuttleCandidateSample, ShuttleTrackSample, TrackResult,
} from './ports.js';

interface Recording {
  readonly source: FlowSource;
  readonly frames: readonly IndexedFrame[];
}

interface ActivePlayHost {
  analyzeActivePlay(court: DetectedCourt, publish: (analysis: ActivePlayAnalysis) => void, signal: AbortSignal): Promise<void>;
}

export interface PlayerTrackAccumulator {
  addFrame(detection: PlayerDetectionSample): void;
  snapshot(endUs: number, complete?: boolean): AutomaticPlayersResult;
}

/** Recording-scoped services used by the editable badminton graph. */
export interface BadmintonStageHost extends Recording, ActivePlayHost {
  sampleCourtFrames(): readonly FrameRef[];
  sampleFrames(periodUs: number): readonly FrameRef[];
  fitCourt(frames: readonly IndexedFrame[], signal: AbortSignal): Promise<AutomaticCourtResult>;
  projectNet(court: DetectedCourt): Quad<Point> | undefined;
  prepareFrames(court: DetectedCourt, frames: readonly IndexedFrame[], cutPeriodUs: number,
    signal: AbortSignal, progress: FlowProgress, onChunk?: (rows: readonly PlayerFrameEvidence[]) => void
  ): Promise<FlowOutcome<readonly PlayerFrameEvidence[]>>;
  detectPlayers(court: DetectedCourt, frames: readonly IndexedFrame[], evidence: readonly PlayerFrameEvidence[],
    settings: PlayerDetectorSettings, signal: AbortSignal, progress: FlowProgress,
    onChunk?: (rows: readonly PlayerDetectionSample[]) => void): Promise<FlowOutcome<readonly PlayerDetectionSample[]>>;
  /** Consume ordered, disjoint batches and finish only after the producer closes its stream successfully. */
  detectPlayersStream?(court: DetectedCourt, frames: readonly IndexedFrame[], evidence: AsyncIterable<readonly PlayerFrameEvidence[]>,
    settings: PlayerDetectorSettings, signal: AbortSignal, progress: FlowProgress,
    onChunk?: (rows: readonly PlayerDetectionSample[]) => void): Promise<FlowOutcome<readonly PlayerDetectionSample[]>>;
  detectYoloPlayers?(court: DetectedCourt, frames: readonly IndexedFrame[],
    evidence: readonly PlayerFrameEvidence[] | AsyncIterable<readonly PlayerFrameEvidence[]>,
    settings: PlayerDetectorSettings, signal: AbortSignal, progress: FlowProgress,
    onChunk?: (rows: readonly PlayerDetectionSample[]) => void): Promise<FlowOutcome<readonly PlayerDetectionSample[]>>;
  trackPlayers(court: DetectedCourt, alignedDetections: readonly PlayerDetectionSample[],
    startUs: number, endUs: number): AutomaticPlayersResult;
  openPlayerTracker?(court: DetectedCourt, startUs: number): PlayerTrackAccumulator | null;
  detectShuttle(court: DetectedCourt, frames: readonly IndexedFrame[], maxCandidates: number,
    signal: AbortSignal, progress: FlowProgress, nativePixels?: boolean): Promise<FlowOutcome<readonly ShuttleCandidateSample[]>>;
  detectTemporalShuttle?(court: DetectedCourt, frames: readonly IndexedFrame[], model: 'tracknet-v3' | 'wasb',
    settings: { threshold: number; crop: boolean; cpu: boolean; overlap: number },
    signal: AbortSignal, progress: FlowProgress): Promise<FlowOutcome<readonly ShuttleCandidateSample[]>>;
  detectYoloShuttle?(court: DetectedCourt, frames: readonly IndexedFrame[], maxCandidates: number,
    scoreThreshold: number, signal: AbortSignal, progress: FlowProgress): Promise<FlowOutcome<readonly ShuttleCandidateSample[]>>;
  trackShuttle(candidates: readonly ShuttleCandidateSample[]): readonly ShuttleTrackSample[];
  detectContactCandidates?(frames: readonly IndexedFrame[], mode: ContactCandidateMode,
    signal: AbortSignal, progress: FlowProgress): Promise<FlowOutcome<readonly number[]>>;
  readAudioTransients(signal: AbortSignal): Promise<readonly number[]>;
  detectContacts(flight: readonly ShuttleTrackSample[], players: Extract<AutomaticPlayersResult, { status: 'tracked' }>,
    audio: readonly number[]): readonly ContactEvent[];
  segmentRallies(flight: readonly ShuttleTrackSample[], contacts?: readonly ContactEvent[]): ActivePlayAnalysis;
}

/** The automatic preset uses the recording's progressive analysis services. */
export interface AutomaticReplayHost extends Recording, ActivePlayHost {
  detectCourt(signal: AbortSignal): Promise<AutomaticCourtResult>;
  trackPlayers(court: DetectedCourt, progress: (update: PlayerTrackingProgress) => void,
    signal: AbortSignal): Promise<AutomaticPlayersResult>;
}

export type RecordingProvider = () => BadmintonStageHost;

/** Resolve frame references against the open recording. A reference to another recording is rejected. */
export function indexedFrames(frames: readonly IndexedFrame[], references: readonly FrameRef[]): readonly IndexedFrame[] {
  return references.map(({ frameId, presentationIndex }) => {
    const frame = frames[presentationIndex];
    if (frame?.id !== frameId) throw new Error('The frame plan does not match the open recording.');
    return frame;
  });
}

/** Index support by presentation time once for a tracker that publishes many snapshots. */
export function trackFrameIndex(frames: readonly IndexedFrame[]) {
  const index = new Map<number, FrameRef[]>();
  for (const [presentationIndex, { id, ordinal, presentationUs, ptsTicks }] of frames.entries()) {
    const ref = { frameId: id, ordinal, presentationIndex, presentationUs, ptsTicks };
    const sameTime = index.get(presentationUs);
    if (sameTime) sameTime.push(ref);
    else index.set(presentationUs, [ref]);
  }
  return index;
}

export function referencedTracks(frames: readonly IndexedFrame[], result: AutomaticPlayersResult,
  index?: ReadonlyMap<number, readonly FrameRef[]>): TrackResult {
  if (result.status !== 'tracked') return { result, sourceFrames: [] };
  const support = new Set(result.tracks.tracks.flatMap(({ marks }) => marks.map(({ time }) => time)));
  const sourceFrames = index
    ? [...support].flatMap((time) => index.get(time) ?? []).sort((a, b) => a.presentationIndex - b.presentationIndex)
    : frames.flatMap(({ id, ordinal, presentationUs, ptsTicks }, presentationIndex) =>
      support.has(presentationUs) ? [{ frameId: id, ordinal, presentationIndex, presentationUs, ptsTicks }] : []);
  return { result, sourceFrames };
}
