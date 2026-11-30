import { readPresentationAac } from './avc-source';

/** Returns timestamped impulses as corroboration for visually identified events. */
export async function readAudioTransients(recording: File, signal: AbortSignal): Promise<readonly number[]> {
  if (typeof AudioDecoder === 'undefined') return [];
  const source = await readPresentationAac(recording, signal);
  if (!source || !(await AudioDecoder.isConfigSupported(source.config)).supported) return [];
  let failure: unknown;
  const events: number[] = [];
  let floor = 0.025;
  let previousPeak = 0;
  const decoder = new AudioDecoder({
    error(error) { failure = error; },
    output(data) {
      try {
        const values = new Float32Array(data.numberOfFrames);
        data.copyTo(values, { planeIndex: 0, format: 'f32-planar' });
        const stride = Math.max(1, Math.round(data.sampleRate / 200));
        for (let start = 0; start < values.length; start += stride) {
          const end = Math.min(values.length, start + stride);
          let peak = 0;
          let energy = 0;
          let peakIndex = start;
          for (let index = start; index < end; index++) {
            const level = Math.abs(values[index]);
            energy += level * level;
            if (level > peak) {
              peak = level;
              peakIndex = index;
            }
          }
          const rms = Math.sqrt(energy / (end - start));
          const timeUs = Math.round(data.timestamp + peakIndex * 1_000_000 / data.sampleRate);
          if (timeUs >= 0 && peak >= 0.065 && peak > 4 * floor && peak > 2.2 * previousPeak
            && peak > 2.6 * rms && timeUs - (events.at(-1) ?? -Infinity) > 55_000) events.push(timeUs);
          floor = floor * 0.95 + Math.min(rms, floor * 2.5) * 0.05;
          previousPeak = peak;
        }
      } catch (error) {
        failure = error;
      } finally {
        data.close();
      }
    },
  });
  try {
    decoder.configure(source.config);
    for (let i = 0; i < source.samples.length; i += 48) {
      signal.throwIfAborted();
      if (failure) return [];
      const samples = source.samples.slice(i, i + 48);
      const left = Math.min(...samples.map((sample) => sample.offset));
      const right = Math.max(...samples.map((sample) => sample.offset + sample.size));
      if (right - left > 4 * 1024 * 1024) return [];
      const bytes = await recording.slice(left, right).arrayBuffer();
      for (const { offset, size, timestamp, duration } of samples) {
        decoder.decode(new EncodedAudioChunk({
          type: 'key', timestamp, duration, data: new Uint8Array(bytes, offset - left, size),
        }));
      }
      while (decoder.decodeQueueSize > 64 && !failure) {
        signal.throwIfAborted();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    await decoder.flush();
    return failure ? [] : events;
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
}

export function hasAudioTransient(events: readonly number[], timeUs: number) {
  let left = 0;
  let right = events.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (events[middle] < timeUs - 55_000) left = middle + 1;
    else right = middle;
  }
  return left < events.length && events[left] <= timeUs + 55_000;
}
