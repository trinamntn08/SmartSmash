import type { ReviewMedia } from '../media/contracts';
import type { Calibration, CalibrationInput, CorkMark, IndexedFrame, Pair, Point, Quad, ShotCandidate } from '../measurement/contracts';

export const corners = [
  'Bottom-left corner', 'Bottom-right corner', 'Top-right corner', 'Top-left corner',
] as const;
export const checkEnds = ['Check length start', 'Check length end'] as const;
export const targetLandmarks = ['Target landmark 1', 'Target landmark 2'] as const;
export const endLandmarks = ['End landmark 1', 'End landmark 2'] as const;
export const shotLandmarks = ['Shot landmark 1', 'Shot landmark 2'] as const;

export type CalibrationSlot = typeof corners[number] | typeof checkEnds[number] |
  typeof targetLandmarks[number] | typeof endLandmarks[number];
export type ShotSlot = typeof shotLandmarks[number] | 'Mark cork';
export type Placement = CalibrationSlot | ShotSlot;
export type Phase = 'calibration' | 'shots' | 'result';

export interface CalibrationDraft {
  readonly targetFrameId: string | null;
  readonly points: Partial<Record<CalibrationSlot, Point>>;
  readonly width: string;
  readonly height: string;
  readonly checkLength: string;
  readonly widthTolerance: string;
  readonly heightTolerance: string;
  readonly checkTolerance: string;
  readonly cornerRadius: string;
}

export interface ShotDraft {
  readonly candidate: ShotCandidate;
  readonly beforeId: string | null;
  readonly afterId: string | null;
  readonly evidence: 'contact' | 'departure' | 'ambiguous';
  readonly landmarks: Partial<Record<typeof shotLandmarks[number], Point>>;
}

export const emptyCalibration: CalibrationDraft = {
  targetFrameId: null, points: {}, width: '', height: '', checkLength: '',
  widthTolerance: '0', heightTolerance: '0', checkTolerance: '0', cornerRadius: '1',
};

export function calibrationInput(
  draft: CalibrationDraft, media: ReviewMedia, revision: number,
): CalibrationInput | null {
  const cornersPx = corners.map((slot) => draft.points[slot]);
  const checkPx = checkEnds.map((slot) => draft.points[slot]);
  const targetPx = targetLandmarks.map((slot) => draft.points[slot]);
  const endPx = endLandmarks.map((slot) => draft.points[slot]);
  const width = Number(draft.width);
  const height = Number(draft.height);
  const checkLength = Number(draft.checkLength);
  const radius = Number(draft.cornerRadius);
  if (!draft.targetFrameId || [...cornersPx, ...checkPx, ...targetPx, ...endPx].some((point) => !point) ||
      ![width, height, checkLength, radius].every(Number.isFinite) ||
      width <= 0 || height <= 0 || checkLength <= 0 || radius < 1) {
    return null;
  }
  return {
    id: 'target', revision, sourceSha256: media.index.clip.sourceSha256, targetFrameId: draft.targetFrameId,
    framingId: media.framingId, cornersPx: cornersPx as unknown as Quad<Point>,
    cornersM: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
    cornerRadiusPx: [radius, radius, radius, radius],
    relativeScaleTolerance: { x: Number(draft.widthTolerance) / width, y: Number(draft.heightTolerance) / height },
    checkLength: { endpointsPx: checkPx as unknown as Pair<Point>, lengthM: checkLength, toleranceM: Number(draft.checkTolerance) },
    landmarksPx: targetPx as Point[],
  };
}

export function createShot(number: number, frame: IndexedFrame, calibration: Calibration): ShotDraft {
  return {
    candidate: {
      id: `shot-${number}`, revision: 1, sourceSha256: calibration.input.sourceSha256,
      calibrationId: calibration.input.id, calibrationRevision: calibration.input.revision,
      navigationFrameId: frame.id, reviewState: 'unfinished', marks: [],
      plane: 'assumed', trackStatus: 'consistent',
    },
    beforeId: null, afterId: null, evidence: 'contact', landmarks: {},
  };
}

export function shotCandidate(
  shot: ShotDraft, calibration: Calibration, endPoints: CalibrationDraft['points'],
): ShotCandidate {
  const nearShotPx = shotLandmarks.map((slot) => shot.landmarks[slot]);
  const endPx = endLandmarks.map((slot) => endPoints[slot]);
  return {
    ...shot.candidate,
    impact: shot.beforeId && shot.afterId ? {
      beforeFrameId: shot.beforeId, afterFrameId: shot.afterId, evidence: shot.evidence,
    } : undefined,
    framing: [...nearShotPx, ...endPx].every(Boolean) ? {
      framingId: calibration.input.framingId, nearShotPx: nearShotPx as Point[], endPx: endPx as Point[],
    } : undefined,
  };
}

export function editShot(shot: ShotDraft, patch: Partial<ShotDraft>, candidatePatch?: Partial<ShotCandidate>): ShotDraft {
  return {
    ...shot, ...patch,
    candidate: {
      ...shot.candidate, ...candidatePatch, revision: shot.candidate.revision + 1,
      reviewState: 'unfinished', skipReason: undefined,
    },
  };
}

export function replaceMark(marks: readonly CorkMark[], mark: CorkMark): CorkMark[] {
  return [...marks.filter(({ frameId }) => frameId !== mark.frameId), mark];
}

export function shotName(id: string): string {
  return `Shot ${id.slice('shot-'.length)}`;
}

export function contactRange(
  shot: ShotDraft, frames: readonly IndexedFrame[], positions: ReadonlyMap<string, number>,
): { before: number; after: number; segment: string } | null {
  if (!shot.beforeId || !shot.afterId || shot.evidence === 'ambiguous') return null;
  const before = positions.get(shot.beforeId);
  const after = positions.get(shot.afterId);
  if (before === undefined || after === undefined || before >= after) return null;
  const start = frames[before];
  const end = frames[after];
  const segment = start.segmentId;
  if (!segment || start.captureUs === null || end.captureUs === null ||
      start.exposure !== 'distinct' || end.exposure !== 'distinct' ||
      end.captureUs <= start.captureUs || end.captureUs - start.captureUs > 10_000 ||
      frames.slice(before, after + 1).some((frame) => frame.segmentId !== segment ||
        frame.issues.some((issue) => issue.stage === 'timing' && issue.severity === 'blocking'))) {
    return null;
  }
  return { before, after, segment };
}
