import { openPresentationAvcSource, type AvcSource, type DecodeSample } from './avc-source';
import type { IndexedFrame } from '../measurement/contracts';

export type AvcFrameSelection = Pick<IndexedFrame, 'id' | 'ordinal' | 'presentationUs'>;

export function selectAvcFrames(frames: readonly IndexedFrame[], periodUs: number): readonly IndexedFrame[] {
  if (!Number.isSafeInteger(periodUs) || periodUs <= 0) throw new RangeError('The sampling period must be positive microseconds.');
  if (!frames.length) return [];
  const selected: IndexedFrame[] = [];
  let nextUs = frames[0].presentationUs;
  for (const [position, frame] of frames.entries()) {
    if (frame.presentationUs >= nextUs || position === frames.length - 1) {
      selected.push(frame);
      nextUs += periodUs * (1 + Math.floor((frame.presentationUs - nextUs) / periodUs));
    }
  }
  return selected;
}

export async function scanAvc(
  recording: File,
  samplePeriodUs: number,
  receive: (frame: VideoFrame, index: IndexedFrame, progress: number) => void,
  signal: AbortSignal,
  inspectFrame?: (frame: VideoFrame, selected: boolean) => void,
): Promise<void> {
  const source = await openPresentationAvcSource(recording, signal);
  return scanOpenedAvc(recording, source, selectAvcFrames(source.metadata.index.frames, samplePeriodUs), receive, signal, inspectFrame);
}

/** Walk backwards in decode order. A B-frame's future reference has an earlier decode index. */
function selectedDecodeRanges(samples: readonly DecodeSample[], selected: ReadonlyMap<number, IndexedFrame>) {
  const required: DecodeSample[] = [];
  let preRoll = false;
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i];
    if (!preRoll && !selected.has(sample.timestamp)) continue;
    required.push(sample);
    preRoll = !sample.sync;
  }
  if (preRoll) throw new Error('The selected video frames are missing an earlier sync sample.');
  return required.reverse();
}

export async function scanOpenedAvc(
  recording: File,
  source: AvcSource,
  selection: readonly AvcFrameSelection[],
  receive: (frame: VideoFrame, index: IndexedFrame, progress: number) => void,
  signal: AbortSignal,
  inspectFrame?: (frame: VideoFrame, selected: boolean) => void,
  beforeSelectedDecode?: (frame: IndexedFrame) => Promise<void>,
  selectedGopsOnly = false,
): Promise<void> {
  signal.throwIfAborted();
  if (!selection.length) return;
  const visible = new Map(source.metadata.index.frames.map((frame) => [frame.ordinal, frame]));
  const selected = new Map<number, IndexedFrame>();
  let previousUs = -1;
  for (const requested of selection) {
    const frame = visible.get(requested.ordinal);
    const sample = source.samples[requested.ordinal];
    if (!frame || !sample || frame.id !== requested.id || frame.presentationUs !== requested.presentationUs
      || frame.presentationUs <= previousUs) {
      throw new Error('Analysis frame selection does not match the recording timeline.');
    }
    selected.set(sample.timestamp, frame);
    previousUs = frame.presentationUs;
  }

  const samples = selectedGopsOnly ? selectedDecodeRanges(source.samples, selected) : source.samples;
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
    for (const sample of samples) {
      // Wait before submitting compressed data so asynchronous inputs never retain decoded frames.
      // AVC decode order can differ from presentation order, so gate each input by its own timestamp.
      if (beforeSelectedDecode) {
        const required = selected.get(sample.timestamp);
        if (required) await beforeSelectedDecode(required);
      }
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
