import type {
  FlowSource, IndexedFrame, PlayerDetectionSample, PlayerFrameEvidence, Point, ShuttleCandidateSample,
} from '../ports.js';

export function finitePoint(point: Point) {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** True when frame-linked rows line up, in order, with the frames a step is about to analyse. */
export function sameFrames(rows: readonly PlayerFrameEvidence[], frames: readonly IndexedFrame[]) {
  return rows.length === frames.length
    && rows.every(({ frameId, timeUs }, index) => frameId === frames[index].id && timeUs === frames[index].presentationUs);
}

/** A host must return one well-formed row per requested frame, in the requested order. */
export function verifyFrameEvidence<T extends PlayerFrameEvidence>(rows: readonly T[], expected: readonly IndexedFrame[]): readonly T[] {
  if (!Array.isArray(rows) || rows.length !== expected.length) throw new Error('Analysis returned an incomplete sample list.');
  for (const [index, frame] of expected.entries()) {
    const row = rows[index];
    if (!row || row.frameId !== frame.id || row.timeUs !== frame.presentationUs || typeof row.cutBefore !== 'boolean'
      || (row.offset !== null && (!row.offset || !finitePoint(row.offset)))) {
      throw new Error('Analysis returned invalid source-frame evidence.');
    }
  }
  return rows;
}

/** Workers send disjoint batches; inspection and downstream stages see immutable, cumulative prefixes. */
export function publishFrameChunks<T extends PlayerFrameEvidence>(frames: readonly IndexedFrame[],
  publish: ((prefix: readonly T[]) => void) | undefined, verify?: (rows: readonly T[], start: number) => void) {
  if (!publish) return undefined;
  let prefix: readonly T[] = [];
  return (rows: readonly T[]) => {
    if (!rows.length) return;
    verifyFrameEvidence(rows, frames.slice(prefix.length, prefix.length + rows.length));
    verify?.(rows, prefix.length);
    prefix = prefix.concat(rows);
    publish(prefix);
  };
}

/** Detector rows must keep the prepared alignment and hold finite boxes inside the source frame. */
export function verifyBoxes(rows: readonly PlayerDetectionSample[], evidence: readonly PlayerFrameEvidence[], source: FlowSource) {
  for (const [index, { boxes, players, offset, cutBefore }] of rows.entries()) {
    const expected = evidence[index];
    if (!expected || offset?.x !== expected.offset?.x || offset?.y !== expected.offset?.y || cutBefore !== expected.cutBefore) {
      throw new Error('The detector returned a different alignment from the prepared frames.');
    }
    if (!Array.isArray(boxes) || !Array.isArray(players) || boxes.some((box) => !box
      || ![box.x, box.y, box.width, box.height, box.score].every(Number.isFinite)
      || box.width <= 0 || box.height <= 0 || box.x < 0 || box.y < 0
      || box.x + box.width > source.width + 1e-6 || box.y + box.height > source.height + 1e-6
      || box.score < 0 || box.score > 1 || typeof box.eligible !== 'boolean')
      || players.some((player) => !player?.groundPx || !finitePoint(player.groundPx)
        || (player.headPx && !finitePoint(player.headPx)) || !Number.isFinite(player.confidence))) {
      throw new Error('The detector returned invalid person-box evidence.');
    }
  }
  return rows;
}

/** Shuttle rows must match the requested frames and hold at most `limit` finite candidates inside the source frame. */
export function verifyShuttleCandidates(
  rows: readonly ShuttleCandidateSample[], expected: readonly IndexedFrame[], limit: number, { width, height }: FlowSource,
) {
  const verified = verifyFrameEvidence(rows, expected);
  if (verified.some(({ candidates }) => !Array.isArray(candidates) || candidates.length > limit
    || candidates.some((candidate) => !candidate?.point || !finitePoint(candidate.point)
      || candidate.point.x < 0 || candidate.point.x >= width || candidate.point.y < 0 || candidate.point.y >= height
      || !Number.isFinite(candidate.strength) || candidate.strength < 0))) {
    throw new Error('Invalid shuttle candidate evidence.');
  }
  return verified;
}
