import { afterEach, expect, it, vi } from 'vitest';
import type { AvcSource, DecodeSample } from '../../src/media/avc-source';
import { scanOpenedAvc } from '../../src/media/scan-avc';
import type { PresentationReviewMedia } from '../../src/media/contracts';
import type { DetectedCourt } from '../../src/analysis/badminton';
import { detectShuttleCandidates, type ShuttleFlowRequest } from '../../src/analysis/rally/shuttle-flow';

afterEach(() => vi.unstubAllGlobals());

it('requests native pixels only for the refinement pass and cleans up the worker', async () => {
  const { source } = fragmentedFixture();
  const media = source.metadata as PresentationReviewMedia;
  const modes: boolean[] = [];
  const close = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage!: (event: unknown) => void;
    terminate = close;
    postMessage(input: ShuttleFlowRequest) {
      modes.push(!!input.nativePixels);
      this.onmessage({ data: { kind: 'complete', samples: [] } });
    }
  });
  for (const native of [undefined, true]) {
    await detectShuttleCandidates(media, {} as DetectedCourt, [], 2, new AbortController().signal, vi.fn(), native);
  }
  expect(modes).toEqual([false, true]);
  expect(close).toHaveBeenCalledTimes(2);
});

function fragmentedFixture() {
  const samples: DecodeSample[] = [0, 3, 1, 2, 4, 7, 5, 6, 8, 11, 9, 10].map((pts, i) => ({
    id: 'frame-' + i, timestamp: pts * 5_000, sync: i % 4 === 0,
    duration: 5_000, offset: Math.floor(i / 4) * 1_000 + i, size: 1,
  }));
  const frames = samples.map(({ id, timestamp }, ordinal) => ({
    id, ordinal, presentationUs: timestamp,
  })).sort((a, b) => a.presentationUs - b.presentationUs);
  const source = { metadata: { index: { frames } }, samples, config: {} } as unknown as AvcSource;
  const file = new File([new Uint8Array(2024)], 'fragments.mp4');
  const reads = vi.spyOn(file, 'slice');
  const closed = vi.fn();
  vi.stubGlobal('EncodedVideoChunk', class { constructor(init: object) { Object.assign(this, init); } });
  vi.stubGlobal('VideoDecoder', class {
    queue: EncodedVideoChunk[] = [];
    constructor(readonly init: VideoDecoderInit) {}
    configure() {}
    close = closed;
    decode(chunk: EncodedVideoChunk) { this.queue.push(chunk); }
    async flush() {
      for (const { timestamp } of this.queue.sort((a, b) => a.timestamp - b.timestamp)) {
        this.init.output({ timestamp, close() {} } as VideoFrame);
      }
    }
  });
  return { file, source, samples, reads, closed, selection: [frames[1], frames[3], frames[9]] };
}

it('decodes the selected B frames in presentation order with sync pre-roll, skipping unrelated fragments', async () => {
  const { file, source, reads, closed, selection } = fragmentedFixture();
  const received: number[] = [];
  await scanOpenedAvc(file, source, selection, (_, frame) => received.push(frame.ordinal),
    new AbortController().signal, undefined, undefined, true);
  expect(received).toEqual([2, 1, 10]);
  expect(reads.mock.calls.map(([offset]) => offset)).toEqual([0, 1, 2, 2008, 2009, 2010]);
  expect(closed).toHaveBeenCalledOnce();
});

it('rejects native refinement without a preceding sync frame and skips all reads when cancelled', async () => {
  const { source, samples, file, selection, reads } = fragmentedFixture();
  samples[0] = { ...samples[0], sync: false };
  await expect(scanOpenedAvc(file, source, selection, vi.fn(), new AbortController().signal,
    undefined, undefined, true)).rejects.toThrow('sync');
  await expect(scanOpenedAvc(file, source, selection, vi.fn(), AbortSignal.abort(), undefined, undefined, true))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(reads).not.toHaveBeenCalled();
});
