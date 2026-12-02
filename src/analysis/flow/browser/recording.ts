import type { PresentationReviewMedia } from '../../../media/contracts';
import type { FlowSource } from '../../../flow/badminton';

export function recordingSource(media: PresentationReviewMedia): FlowSource {
  const { clip, timeBase } = media.index;
  return {
    ...clip, timeBase, byteLength: media.byteLength, codec: media.codec, framingId: media.framingId,
    width: media.geometry.width, height: media.geometry.height, playbackOffsetUs: media.playbackOffsetUs,
  };
}
