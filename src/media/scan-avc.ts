import { openPresentationAvcSource } from './avc-source';
import type { IndexedFrame } from '../measurement/contracts';

export async function scanAvc(
  recording: File,
  samplePeriodUs: number,
  receive: (frame: VideoFrame, index: IndexedFrame, progress: number) => void,
  signal: AbortSignal,
  inspectFrame?: (frame: VideoFrame, selected: boolean) => void,
): Promise<void> {
  const source = await openPresentationAvcSource(recording, signal);
  const { frames } = source.metadata.index;
  const selected = new Map<number, IndexedFrame>();
  let nextUs = frames[0].presentationUs;
  for (const [position, frame] of frames.entries()) {
    if (frame.presentationUs >= nextUs || position === frames.length - 1) {
      selected.set(source.samples[frame.ordinal].timestamp, frame);
      nextUs += samplePeriodUs * (1 + Math.floor((frame.presentationUs - nextUs) / samplePeriodUs));
    }
  }

  let failure: unknown;
  let completed = 0;
  let lastUs = -1;
  const decoder = new VideoDecoder({
    output(frame) {
      try {
        if (signal.aborted || failure) return;
        const index = selected.get(frame.timestamp);
        inspectFrame?.(frame, index !== undefined);
        if (!index) return;
        if (index.presentationUs <= lastUs) throw new Error('Analysis frames decoded out of presentation order.');
        lastUs = index.presentationUs;
        receive(frame, index, ++completed / selected.size);
      } catch (error) {
        failure = error;
      } finally {
        frame.close();
      }
    },
    error(error) { failure = error; },
  });
  const close = () => { if (decoder.state !== 'closed') decoder.close(); };
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    decoder.configure(source.config);
    for (const sample of source.samples) {
      while (decoder.decodeQueueSize >= 8 && !failure && !signal.aborted) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      signal.throwIfAborted();
      if (failure) throw failure;
      const data = await recording.slice(sample.offset, sample.offset + sample.size).arrayBuffer();
      signal.throwIfAborted();
      if (failure) throw failure;
      decoder.decode(new EncodedVideoChunk({
        type: sample.sync ? 'key' : 'delta', timestamp: sample.timestamp, duration: sample.duration, data,
      }));
    }
    await decoder.flush();
    signal.throwIfAborted();
    if (failure) throw failure;
    if (completed !== selected.size) throw new Error('Analysis could not read all selected video frames.');
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
