import type { FrameTimeline, IndexedFrame, Point, Quad, ShotReview } from '../measurement/contracts';
import { buildCourtTracks, playerMovementAt } from './court';
import type { CourtTracks, RallyPlayer, RallyPlayerView } from './court';
import { analyzeStrokes, strokeMetricsAt } from './strokes';
import type { RallyStrokes, RallyStrokeMarks, RallyStrokeMetrics } from './strokes';

export { calibrateCourt, courtCornerLabels, doublesCourt, maxGroundGapUs } from './court';
export type { GroundMark, RallyPlayer, RallyPlayerView } from './court';
export { isRallyTimeFrame } from './strokes';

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
