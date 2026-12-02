import type { Point, Quad } from '../../geometry/projective';
import type { IndexedFrame } from '../../measurement/contracts';
import type { AutomaticCourtResult } from '../court/detect-court';
import type { AutomaticPlayersResult, PlayerDetection } from '../players/assemble-player-tracks';
import type { ActivePlayAnalysis } from '../rally/active-play';
import type { ContactEvent } from '../rally/replay-measurements';

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type FlowParameters = Readonly<Record<string, Json>>;
export type FlowProgress = (done: number, total: number | null) => void;

export interface VersionRef {
  readonly id: string;
  readonly version: number;
}

export interface FlowNode {
  readonly id: string;
  readonly contract: VersionRef;
  readonly algorithm: VersionRef;
  readonly params: FlowParameters;
}

export interface Endpoint {
  readonly node: string;
  readonly port: string;
}

export interface FlowGraph {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly { readonly from: Endpoint; readonly to: Endpoint }[];
}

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

export type PlayerDetectorId = 'efficientdet-near-crop' | 'efficientdet-full-frame';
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
  readonly point: Point;
  readonly strength: number;
}

export interface ShuttleCandidateSample extends PlayerFrameEvidence {
  readonly candidates: readonly ShuttleCandidate[];
}

export interface ShuttleTrackSample extends PlayerFrameEvidence {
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
  'audio-transients@1': readonly number[];
  'contact-events@1': readonly ContactEvent[];
  'rally-intervals@1': ActivePlayAnalysis;
}

export type FlowSchema = keyof FlowPortValues;

export interface FlowNodeOption {
  readonly contract: VersionRef;
  readonly inputs: Readonly<Record<string, { readonly schema: FlowSchema; readonly optional?: true }>>;
  readonly output: { readonly port: string; readonly schema: FlowSchema };
  readonly algorithms: readonly { readonly ref: VersionRef; readonly defaults: FlowParameters }[];
}

export type FlowOutcome<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'insufficient-evidence' | 'unsupported-input'; readonly reason: string }
  | { readonly status: 'execution-error'; readonly reason: string };

export interface FlowNodeArtifact {
  readonly nodeId: string;
  readonly port: string;
  readonly key: string;
  readonly schema: FlowSchema;
  readonly outcome: FlowOutcome<FlowPortValues[FlowSchema]> | { readonly status: 'blocked'; readonly reason: string };
}

export interface FlowNodeReport {
  readonly id: string;
  readonly status: 'waiting' | 'running' | 'complete' | 'reused' | 'blocked' | 'unavailable' | 'failed' | 'cancelled';
  readonly reason?: string;
  readonly outcome?: FlowOutcome<unknown>['status'];
  readonly done?: number;
  readonly total?: number | null;
  readonly timingMs?: number;
  /** Relative to the run's monotonic clock. Reused and unstarted nodes have no invocation start. */
  readonly readyMs?: number;
  readonly startedMs?: number;
  readonly finishedMs?: number;
  readonly artifactKey?: string;
  readonly inputKeys?: Readonly<Record<string, string>>;
}

export interface FlowRun {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly graph: FlowGraph;
  readonly resolvedGraph?: FlowGraph;
  readonly source: FlowSource;
  readonly provenance: FlowParameters;
  readonly phase: 'running' | 'complete' | 'cancelled' | 'failed';
  readonly nodes: readonly FlowNodeReport[];
  readonly elapsedMs?: number;
  readonly artifacts?: readonly FlowNodeArtifact[];
  readonly diagnostics?: readonly string[];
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

export interface FlowContext {
  readonly source: FlowSource;
  readonly frames: readonly IndexedFrame[];
  readonly signal: AbortSignal;
  readonly onProgress: FlowProgress;
}
