import { expect, it, vi } from 'vitest';
import type { IndexedFrame } from '../../src/analysis/badminton';
import type { PresentationReviewMedia } from '../../src/media/contracts';
import { detectYoloContactCandidates } from '../../src/analysis/flow/browser/yolo-contacts';
import { inferYoloFrames, type YoloBox } from '../../src/analysis/flow/browser/yolo-inference';

vi.mock('../../src/analysis/flow/browser/yolo-inference', () => ({ inferYoloFrames: vi.fn() }));

const frames = Array.from({ length: 14 }, (_, ordinal): IndexedFrame => ({
  id: 'frame-' + ordinal, ordinal, ptsTicks: ordinal, dtsTicks: ordinal, durationTicks: 1,
  presentationUs: 1_000_000 + ordinal * 33_333, sync: ordinal === 0, exposure: 'distinct',
  captureUs: null, segmentId: null, issues: [],
}));
const media = { geometry: { width: 640 } } as PresentationReviewMedia;
const point = (x: number) => ({ x, y: 80 });

function detect(ordinal: number, model: 'pose' | 'shuttle'): YoloBox[] {
  if (model === 'shuttle') {
    // The departure falls at the boundary between two inference batches.
    return ordinal < 8 ? [] : [{ x: 111 + (ordinal - 8) * 13, y: 78, width: 4, height: 4, score: .9 }];
  }
  const wrist = [101, 102, 104, 112, 134, 147, 150, 151][Math.min(7, Math.max(0, ordinal - 5))];
  return [{ x: 80, y: 50, width: 40, height: 100, score: .9,
    arms: { right: { shoulder: point(100), elbow: point(105), wrist: point(wrist), confidence: .9 } } }];
}

it('links contacts across batch boundaries and only requests models used by the selected algorithm', async () => {
  const infer = vi.mocked(inferYoloFrames);
  infer.mockImplementation(async (_media, selected, model) => selected.map(frame => detect(frame.ordinal, model)));
  const signal = new AbortController().signal;
  for (const mode of ['yolo-pose', 'yolo-shuttle', 'yolo-pose-shuttle'] as const) {
    infer.mockClear();
    const progress = vi.fn();
    const result = await detectYoloContactCandidates(media, frames, mode, signal, progress);
    const modelsCalled = new Set(infer.mock.calls.map(call => call[2]));
    if (mode === 'yolo-pose') {
      expect(modelsCalled).toEqual(new Set(['pose']));
      expect(result.length).toBeGreaterThan(0);
    } else {
      expect(modelsCalled).toEqual(new Set(mode === 'yolo-shuttle' ? ['shuttle'] : ['shuttle', 'pose']));
      expect(result).toEqual([frames[8].presentationUs]);
    }
    expect(progress).toHaveBeenLastCalledWith(frames.length, frames.length);
  }
});

it('stops issuing inference batches after a run is cancelled', async () => {
  const controller = new AbortController();
  const infer = vi.mocked(inferYoloFrames);
  infer.mockClear();
  infer.mockImplementation(async (_media, selected) => selected.map(() => []));
  const pending = detectYoloContactCandidates(media, frames, 'yolo-pose', controller.signal, () => controller.abort());
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(infer).toHaveBeenCalledTimes(1);
});
