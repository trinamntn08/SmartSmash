import type { PresentationReviewMedia } from '../../../media/contracts';
import type { ContactCandidateMode, FlowProgress, IndexedFrame } from '../../badminton';
import { directionChangeCandidates } from '../../rally/direction-change';
import { yoloContactVariants, type EvidenceFrame } from '../../rally/yolo-contact-variants';
import { inferYoloFrames, type YoloBox } from './yolo-inference';

function center({ x, y, width, height }: YoloBox) {
  return { x: x + width / 2, y: y + height / 2 };
}

export async function detectYoloContactCandidates(
  media: PresentationReviewMedia, frames: readonly IndexedFrame[], mode: ContactCandidateMode,
  signal: AbortSignal, progress: FlowProgress,
) {
  const pose = mode !== 'yolo-shuttle';
  const shuttle = mode !== 'yolo-pose';
  const evidence: EvidenceFrame[] = [];
  for (let start = 0; start < frames.length; start += 8) {
    signal.throwIfAborted();
    const batch = frames.slice(start, start + 8);
    const people = pose ? await inferYoloFrames(media, batch, 'pose', signal) : undefined;
    const shuttles = shuttle ? await inferYoloFrames(media, batch, 'shuttle', signal) : undefined;
    for (const [index, frame] of batch.entries()) {
      // Match the confidence and detection limits used to extract the benchmark observations.
      const players = people?.[index].filter(box => box.score >= 0.25).slice(0, 12).flatMap(box =>
        box.arms && (box.arms.left || box.arms.right)
          ? [{ center: center(box), height: box.height, arms: box.arms }] : []) ?? [];
      const candidates = shuttles?.[index].filter(box => box.score >= 0.15).slice(0, 5)
        .map(box => ({ ...center(box), confidence: box.score })) ?? [];
      evidence.push({ timeUs: frame.presentationUs, players, shuttles: candidates });
    }
    progress(evidence.length, frames.length);
  }
  signal.throwIfAborted();
  const variants = yoloContactVariants({ frames: evidence, width: media.geometry.width, models: { pose, shuttle } },
    directionChangeCandidates);
  return variants[mode]!;
}
