import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PresentationReviewMedia } from '../../src/media/contracts';
import type { DetectedCourt, IndexedFrame, PlayerFrameEvidence } from '../../src/analysis/badminton';
import { detectYoloPlayers, detectYoloShuttle } from '../../src/analysis/flow/browser/yolo-detectors';
import { inferYoloFrames, type YoloBox } from '../../src/analysis/flow/browser/yolo-inference';

vi.mock('../../src/analysis/flow/browser/yolo-inference', () => ({ inferYoloFrames: vi.fn() }));

const court: DetectedCourt = {
  status: 'detected', corners: [{ x: 10, y: 230 }, { x: 310, y: 230 }, { x: 250, y: 60 }, { x: 70, y: 60 }], lines: [],
};
const frames: IndexedFrame[] = Array.from({ length: 5 }, (_, ordinal) => ({
  id: `frame-${ordinal}`, ordinal, ptsTicks: ordinal, dtsTicks: ordinal, durationTicks: 1, sync: ordinal === 0,
  presentationUs: ordinal * 33_333, exposure: 'distinct', captureUs: null, segmentId: null, issues: [],
}));
const media = { geometry: { width: 320, height: 240 } } as PresentationReviewMedia;
const signal = new AbortController().signal;
const person = { x: 120, y: 100, width: 40, height: 100, score: 0.8 };
const feed = (boxes: readonly YoloBox[], cutAt?: number) => vi.mocked(inferYoloFrames).mockImplementation(
  async (_media, selected, _model, _signal, onFrame) => selected.map((frame, i) => {
    const bitmap = { shade: frame.ordinal === cutAt ? 255 : 0 } as unknown as ImageBitmap;
    onFrame?.(i, bitmap, boxes);
    return boxes;
  }),
);

beforeEach(() => {
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      let shade = 0;
      return {
        canvas: this,
        drawImage(frame: { shade: number }) { shade = frame.shade; },
        getImageData(_x: number, _y: number, width: number, height: number) {
          return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(shade) };
        },
      };
    }
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('keeps source boxes on streamed frames and projects only aligned near-side players for the tracker', async () => {
  const infer = feed([{ ...person, score: 0.09 }, person, { x: 120, y: 12, width: 40, height: 60, score: 0.75 }]);
  const evidence: PlayerFrameEvidence[] = frames.map(({ id, presentationUs }, i) => ({
    frameId: id, timeUs: presentationUs, offset: i === 3 ? null : { x: 2, y: -3 }, cutBefore: i === 3,
  }));
  async function* stream() { yield evidence.slice(0, 3); yield evidence.slice(3); }
  const publish = vi.fn();
  const result = await detectYoloPlayers(media, court, frames, stream(),
    { id: 'yolo11n-pose', scoreThreshold: 0.28, maxResults: 2 }, signal, vi.fn(), publish);
  expect(infer.mock.calls.map((call) => [call[1].length, call[2], call[5]])).toEqual([[3, 'pose', 0.28], [2, 'pose', 0.28]]);
  expect(publish.mock.calls.map(([rows]) => rows.length)).toEqual([3, 2]);
  expect(result.map(({ frameId }) => frameId)).toEqual(frames.map(({ id }) => id));
  expect(result[0].boxes).toEqual([{ ...person, eligible: true }, { x: 120, y: 12, width: 40, height: 60, score: 0.75, eligible: false }]);
  expect(result[0].players).toHaveLength(1);
  expect(result[0].players[0]).toMatchObject({ groundPx: { x: 138, y: 203 }, headPx: { x: 138, y: 103 }, shirt: [0, 0, 0] });
  expect(result[3]).toMatchObject({ ...evidence[3], boxes: [], players: [] });
});

it('passes source-centred shuttle candidates to the existing tracker and carries a cut across inference batches', async () => {
  feed([{ x: 12, y: 15, width: 6, height: 8, score: 0.3 }, { ...person, score: 0.95 }], 3);
  const progress = vi.fn();
  const rows = await detectYoloShuttle(media, court, frames, 1, 0.4, signal, progress);
  expect(rows[0].candidates).toEqual([{ point: { x: 140, y: 150 }, strength: 0.95 * 255 }]);
  expect(rows[3]).toMatchObject({ frameId: 'frame-3', cutBefore: true, offset: null, candidates: [] });
  expect(rows[4]).toMatchObject({ frameId: 'frame-4', offset: null, candidates: [] });
  expect(progress).toHaveBeenLastCalledWith(5, 5);
});
