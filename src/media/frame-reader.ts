import type { AvcSource } from './avc-source';
import { MediaError } from './media-error';

const FRAME_BUDGET = 8;
const QUEUE_BUDGET = 8;

// Some engines expose these WebCodecs properties before the bundled DOM types.
type FrameWithOrientation = VideoFrame & { readonly rotation?: number; readonly flip?: boolean };

export class FrameReader {
  private readonly frames = new Map<number, VideoFrame>();
  private readonly ordinals: ReadonlyMap<string, number>;

  constructor(
    private readonly recording: File,
    private readonly source: AvcSource,
  ) {
    this.ordinals = new Map(source.samples.map((sample, ordinal) => [sample.id, ordinal]));
  }

  async probe(signal: AbortSignal): Promise<void> {
    if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined'
      || typeof createImageBitmap === 'undefined' || !(await VideoDecoder.isConfigSupported(this.source.config)).supported) {
      throw new MediaError('decoder', 'media-decoder-unavailable',
        'Open SmartSmash in desktop Chrome with AVC WebCodecs support and try the recording again.');
    }
    const first = this.ordinals.get(this.source.metadata.index.frames[0]?.id);
    if (first === undefined) throw new MediaError('decoder', 'media-frame-missing', 'The recording has no readable frames.');
    await this.decode(first, signal);
  }

  async read(frameId: string, signal: AbortSignal): Promise<ImageBitmap> {
    const ordinal = this.ordinals.get(frameId);
    if (ordinal === undefined) {
      throw new MediaError('decoder', 'media-unknown-frame', 'Select a frame from the current recording.');
    }
    signal.throwIfAborted();
    if (!this.frames.has(ordinal)) await this.decode(ordinal, signal);
    const frame = this.frames.get(ordinal);
    if (!frame) {
      throw new MediaError('decoder', 'media-frame-missing', 'Chrome did not return the selected source frame.');
    }
    const bitmap = await createImageBitmap(frame);
    if (signal.aborted) {
      bitmap.close();
      signal.throwIfAborted();
    }
    return bitmap;
  }

  dispose(): void {
    for (const frame of this.frames.values()) frame.close();
    this.frames.clear();
  }

  private async decode(target: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    this.dispose();
    const { samples, config, metadata } = this.source;
    let start = target;
    while (start > 0 && !samples[start].sync) start -= 1;
    const end = Math.min(samples.length, target + FRAME_BUDGET);
    const submitted = new Map<number, number>();
    const received = new Set<number>();
    let error: Error | DOMException | undefined;
    const decoder = new VideoDecoder({
      output: (frame) => {
        const ordinal = submitted.get(frame.timestamp);
        const visible = frame.visibleRect;
        const { rotation = 0, flip = false } = frame as FrameWithOrientation;
        if (ordinal === undefined || received.has(ordinal)) {
          error = new MediaError('decoder', 'media-frame-linkage', 'Chrome returned a frame without a unique matching source sample.');
        } else if (!visible || visible.x !== 0 || visible.y !== 0
          || visible.width !== metadata.geometry.width || visible.height !== metadata.geometry.height
          || frame.displayWidth !== metadata.geometry.width || frame.displayHeight !== metadata.geometry.height
          || rotation !== 0 || flip) {
          error = new MediaError('decoder', 'media-frame-geometry', 'The recording decoded with an unsupported crop or orientation.');
        } else {
          received.add(ordinal);
          if (ordinal >= target && !signal.aborted && !error) {
            this.frames.set(ordinal, frame);
            return;
          }
        }
        frame.close();
      },
      error: (cause) => { error = cause; },
    });
    const close = () => { if (decoder.state !== 'closed') decoder.close(); };
    signal.addEventListener('abort', close, { once: true });
    try {
      decoder.configure(config);
      for (let ordinal = start; ordinal < end; ordinal += 1) {
        while (decoder.decodeQueueSize >= QUEUE_BUDGET && !error && !signal.aborted) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        signal.throwIfAborted();
        if (error) throw error;
        const sample = samples[ordinal];
        const buffer = await this.recording.slice(sample.offset, sample.offset + sample.size).arrayBuffer();
        signal.throwIfAborted();
        if (error) throw error;
        submitted.set(sample.timestamp, ordinal);
        decoder.decode(new EncodedVideoChunk({
          type: sample.sync ? 'key' : 'delta',
          timestamp: sample.timestamp,
          duration: sample.duration,
          data: buffer,
        }));
      }
      await decoder.flush();
      signal.throwIfAborted();
      if (error) throw error;
      if (received.size !== submitted.size || !this.frames.has(target)) {
        throw new MediaError('decoder', 'media-frame-linkage', 'Chrome dropped an expected source sample during decode.');
      }
    } catch (cause) {
      this.dispose();
      throw cause;
    } finally {
      signal.removeEventListener('abort', close);
      close();
    }
  }
}
