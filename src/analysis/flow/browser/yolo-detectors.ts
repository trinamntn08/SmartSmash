import { invertMatrix3 } from '../../../geometry/projective';
import type { PresentationReviewMedia } from '../../../media/contracts';
import type {
  DetectedCourt, FlowProgress, IndexedFrame, PlayerDetection, PlayerDetectionSample, PlayerDetectorSettings,
  PlayerFrameEvidence, ShuttleCandidateSample,
} from '../../badminton';
import { calibrateCourt, courtMidpointY } from '../../court/court-geometry';
import { createNearPlayerRegion, projectPlayerDetection, regionBox } from '../../players/player-pixels';
import { createShuttleFrameAlignment } from '../../rally/shuttle-alignment';
import { inferYoloFrames, type YoloBox } from './yolo-inference';

// Limit the number of decoded bitmaps kept alive while the local model runs.
const batchSize = 4;
function strongest(boxes: readonly YoloBox[], minimum: number, limit: number) {
  return boxes.filter(({ score }) => score >= minimum).sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function detectYoloPlayers(media: PresentationReviewMedia, court: DetectedCourt, frames: readonly IndexedFrame[],
  evidence: readonly PlayerFrameEvidence[] | AsyncIterable<readonly PlayerFrameEvidence[]>, settings: PlayerDetectorSettings,
  signal: AbortSignal, progress: FlowProgress, publish?: (rows: readonly PlayerDetectionSample[]) => void) {
  signal.throwIfAborted();
  const toCourt = calibrateCourt(court.corners);
  const toSource = toCourt && invertMatrix3(toCourt);
  if (!toCourt || !toSource) throw new Error('Player detection could not map the fitted court.');
  const netY = court.netY ?? courtMidpointY;
  const { width, height } = media.geometry;
  const near = createNearPlayerRegion(court.corners, toSource, netY, width, height);
  const result: PlayerDetectionSample[] = [];
  progress(0, frames.length);
  const batches = Symbol.asyncIterator in evidence ? evidence : [evidence];
  for await (const batch of batches) {
    for (let start = 0; start < batch.length; start += batchSize) {
      signal.throwIfAborted();
      const alignment = batch.slice(start, start + batchSize);
      const selected = frames.slice(result.length, result.length + alignment.length);
      const rows: PlayerDetectionSample[] = [];
      await inferYoloFrames(media, selected, 'pose', signal, (index, image, detections) => {
        const row = alignment[index];
        const players: PlayerDetection[] = [];
        const boxes: PlayerDetectionSample['boxes'][number][] = [];
        if (row.offset) {
          near.draw(image);
          for (const box of strongest(detections, settings.scoreThreshold, settings.maxResults)) {
            const normal = regionBox({ originX: box.x, originY: box.y, width: box.width, height: box.height, angle: 0 }, near);
            const player = projectPlayerDetection(normal, box.score, near, toCourt, toSource, netY, row.offset);
            if (player) players.push(player);
            boxes.push({ x: box.x, y: box.y, width: box.width, height: box.height, score: box.score, eligible: player !== null });
          }
        }
        rows.push({ ...row, boxes, players });
      }, settings.scoreThreshold);
      result.push(...rows);
      publish?.(rows);
      progress(result.length, frames.length);
    }
  }
  return result;
}

export async function detectYoloShuttle(media: PresentationReviewMedia, court: DetectedCourt, frames: readonly IndexedFrame[],
  maxCandidates: number, scoreThreshold: number, signal: AbortSignal, progress: FlowProgress) {
  signal.throwIfAborted();
  const inspectAlignment = createShuttleFrameAlignment(court.alignment, media.geometry.width, media.geometry.height);
  const result: ShuttleCandidateSample[] = [];
  progress(0, frames.length);
  for (let start = 0; start < frames.length; start += batchSize) {
    const batch = frames.slice(start, start + batchSize);
    await inferYoloFrames(media, batch, 'shuttle', signal, (index, image, boxes) => {
      const { id, presentationUs } = batch[index];
      const { offset, cutBefore } = inspectAlignment(image);
      const candidates = offset && !cutBefore ? strongest(boxes, scoreThreshold, maxCandidates).map((box) => ({
        point: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        // Observed-path association scores strength on the bright-motion detector's 0..255 scale.
        strength: box.score * 255,
      })) : [];
      result.push({ frameId: id, timeUs: presentationUs, offset, cutBefore, candidates });
    }, scoreThreshold);
    progress(result.length, frames.length);
  }
  return result;
}
