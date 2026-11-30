import type { FrameTimeline, IndexedFrame, Point, Quad, ShotReview } from '../../measurement/contracts';
import { buildCourtTracks, playerMovementAt } from '../players/player-movement';
import type { CourtTracks, RallyPlayer, RallyPlayerView } from '../players/player-movement';
import { analyzeStrokes, strokeMetricsAt } from './stroke-metrics';
import type { RallyStrokes, RallyStrokeMarks, RallyStrokeMetrics } from './stroke-metrics';

export interface RallyDraft extends RallyStrokeMarks {
  readonly courtCorners: Quad<Point> | null;
  readonly players: readonly RallyPlayer[];
}

export interface RallyAnalysis extends RallyStrokes, CourtTracks {}

export interface RallyFrameView extends RallyStrokeMetrics {
  readonly players: readonly RallyPlayerView[];
}

export function analyzeRally(
  draft: RallyDraft, frames: readonly IndexedFrame[], reviews: readonly ShotReview[],
  timeline: FrameTimeline = 'capture',
): RallyAnalysis {
  const strokes = analyzeStrokes(draft, frames, reviews, timeline);
  return { ...strokes, ...buildCourtTracks(draft.players, strokes.frames, draft.courtCorners) };
}

export function rallyFrame(analysis: RallyAnalysis, frameId: string): RallyFrameView {
  return {
    ...strokeMetricsAt(analysis, frameId),
    players: playerMovementAt(analysis, analysis.range?.start.timeUs ?? null, analysis.frames.get(frameId)?.timeUs ?? null),
  };
}
