import type {
  ExecutionContext, FlowNodeArtifact as NodeArtifact, FlowParameters, NumberSetting, RunSnapshot, VersionRef,
} from '../../flow/index.js';
import type { ActivePlayAnalysis, AutomaticCourtResult, AutomaticPlayersResult, ContactEvent, IndexedFrame, PlayerDetection, Point, Quad } from './evidence.js';

export type * from './evidence.js';
export type { FlightAnalysis, FlightEstimate } from './flight.js';
export type { ShotClass } from './shots.js';
export type { Endpoint, FlowGraph, FlowNode, FlowNodeReport, FlowOutcome, FlowParameters, FlowProgress, Json, VersionRef } from '../../flow/index.js';

export interface FlowSource {
  readonly sourceSha256: string;
  readonly trackId: number;
  readonly byteLength: number;
  readonly framingId: string;
  readonly width: number;
  readonly height: number;
  readonly codec: string;
  readonly playbackOffsetUs: number;
  readonly timeBase: { readonly numerator: number; readonly denominator: number };
}

export interface FrameRef {
  readonly frameId: string;
  readonly ordinal: number;
  readonly presentationIndex: number;
  readonly presentationUs: number;
  readonly ptsTicks: number;
}

export interface FramePlan {
  readonly court: readonly FrameRef[];
  readonly players: readonly FrameRef[];
  readonly shuttle?: readonly FrameRef[];
}

export type PlayerDetectorId = 'efficientdet-near-crop' | 'efficientdet-full-frame' | 'yolo11n-pose';
export type DetectedCourt = Extract<AutomaticCourtResult, { status: 'detected' }>;

export interface PlayerDetectorSettings {
  readonly id: PlayerDetectorId;
  readonly scoreThreshold: number;
  readonly maxResults: number;
}

export interface PlayerFrameEvidence {
  readonly frameId: string;
  readonly timeUs: number;
  readonly offset: Point | null;
  readonly cutBefore: boolean;
}

export interface PersonBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly score: number;
  readonly eligible: boolean;
}

export interface PlayerDetectionSample extends PlayerFrameEvidence {
  /** Boxes use oriented source pixels. The tracker consumes fitted reference-image points. */
  readonly boxes: readonly PersonBox[];
  readonly players: readonly PlayerDetection[];
}

export interface TrackResult {
  readonly result: AutomaticPlayersResult;
  readonly sourceFrames: readonly FrameRef[];
}

export interface FlowNet {
  readonly kind: 'observed' | 'estimated';
  readonly points: Quad<Point>;
  readonly floorYM: number | null;
}

export interface ShuttleCandidate {
  readonly confidence?: number;
  readonly point: Point;
  readonly strength: number;
}

export interface ShuttleCandidateSample extends PlayerFrameEvidence {
  readonly inference?: { readonly backend: string; readonly modelSha256: string };
  readonly candidates: readonly ShuttleCandidate[];
}

export interface ShuttleTrackSample extends PlayerFrameEvidence {
  readonly predicted?: Point;
  readonly filtered?: Point;
  readonly uncertaintyPx?: number;
  readonly point: Point | null;
  readonly segment: number | null;
}

export interface FlowReplay {
  readonly hasCourt: boolean;
  readonly sampledThroughUs: number | null;
  readonly trackedThroughUs: number | null;
  readonly supportedRallies?: number;
}

export interface FlowPortValues {
  'recording@1': FlowSource;
  'frame-plan@1': FramePlan;
  'court-fit@1': DetectedCourt;
  'frame-evidence@1': readonly PlayerFrameEvidence[];
  'player-detections@1': readonly PlayerDetectionSample[];
  'player-tracks@1': TrackResult;
  'replay@1': FlowReplay;
  'net-evidence@1': FlowNet;
  'shuttle-candidates@1': readonly ShuttleCandidateSample[];
  'shuttle-tracks@1': readonly ShuttleTrackSample[];
  'flight-estimates@1': import('./flight.js').FlightAnalysis;
  'shot-classes@1': readonly import('./shots.js').ShotClass[];
  'audio-transients@1': readonly number[];
  'contact-candidates@1': readonly ContactCandidate[];
  'contact-events@1': readonly ContactEvent[];
  'rally-intervals@1': ActivePlayAnalysis;
}

export type ContactCandidateMode = 'yolo-pose' | 'yolo-shuttle' | 'yolo-pose-shuttle';
export interface ContactCandidate {
  readonly frameId: string;
  readonly timeUs: number;
}

export type FlowSchema = keyof FlowPortValues;

/** A parameter as an editor shows it: its label, default and accepted range. */
export type FlowParameterOption = NumberSetting;

/** A stage as an editor lists it. A title is absent when the contract declares none, so the editor can name the ID itself. */
export interface FlowNodeOption {
  readonly contract: VersionRef;
  readonly title?: string;
  readonly inputs: Readonly<Record<string, { readonly schema: FlowSchema; readonly optional?: true }>>;
  readonly output: { readonly port: string; readonly schema: FlowSchema };
  readonly algorithms: readonly {
    readonly ref: VersionRef;
    readonly title?: string;
    readonly defaults: FlowParameters;
    readonly parameters: Readonly<Record<string, FlowParameterOption>>;
  }[];
}

export type FlowNodeArtifact = NodeArtifact<FlowPortValues>;

export interface FlowRun extends RunSnapshot<FlowPortValues, FlowSource> {
  readonly framePlan?: FramePlan;
  readonly court?: AutomaticCourtResult;
  readonly detections?: readonly PlayerDetectionSample[];
  readonly players?: AutomaticPlayersResult;
  readonly trackFrames?: readonly FrameRef[];
  readonly alignment?: readonly PlayerFrameEvidence[];
  readonly replay?: FlowReplay;
  readonly net?: FlowNet;
  readonly shuttleCandidates?: readonly ShuttleCandidateSample[];
  readonly shuttleTracks?: readonly ShuttleTrackSample[];
  readonly contacts?: readonly ContactEvent[];
  readonly rallies?: ActivePlayAnalysis;
}

export interface RecordingContext {
  readonly source: FlowSource;
  readonly frames: readonly IndexedFrame[];
}

export type FlowContext<Output = never, Inputs = object> = RecordingContext & ExecutionContext<Output, Inputs>;
