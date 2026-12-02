import type { PresentationReviewMedia } from '../../../media/contracts';
import type { IndexedFrame } from '../../../measurement/contracts';
import { MediaError } from '../../../media/media-error';
import type { createPlayerAnalysisHost } from '../../players/player-flow';
import type { FlowOutcome, FlowSource, FrameRef } from '../contracts';

export function recordingSource(media: PresentationReviewMedia): FlowSource {
  const { clip, timeBase } = media.index;
  return {
    ...clip, timeBase, byteLength: media.byteLength, codec: media.codec, framingId: media.framingId,
    width: media.geometry.width, height: media.geometry.height, playbackOffsetUs: media.playbackOffsetUs,
  };
}

export function openFlowRecording(media: PresentationReviewMedia, host: ReturnType<typeof createPlayerAnalysisHost>) {
  const { frames } = media.index;
  const source = recordingSource(media);
  const frameRefs: readonly FrameRef[] = frames.map(({ id, ordinal, presentationUs, ptsTicks }, presentationIndex) => ({
    frameId: id, ordinal, presentationIndex, presentationUs, ptsTicks,
  }));
  const byId = new Map(frameRefs.map((frame) => [frame.frameId, frame]));
  const frameReference = ({ id }: IndexedFrame): FrameRef => byId.get(id)!;
  const indexedFrames = (references: readonly FrameRef[]) => references.map((reference) => frames[reference.presentationIndex]);
  return { media, source, frames, frameRefs, frameReference, indexedFrames, host };
}

export type RecordingProvider = () => ReturnType<typeof openFlowRecording>;

export async function mediaOutcome<T>(work: () => Promise<T>): Promise<FlowOutcome<T>> {
  try {
    return { status: 'ok', value: await work() };
  } catch (error) {
    if (error instanceof MediaError) return { status: 'unsupported-input', reason: error.issue.message };
    throw error;
  }
}
