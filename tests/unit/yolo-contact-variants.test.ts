import { expect, it } from 'vitest';
import { readYoloObservations, yoloContactVariants } from '../../scripts/yolo-contact-variants';
import { directionChangeCandidates } from '../../scripts/stroke-benchmark';

const hash = 'a'.repeat(64);
const model = { name: 'test.pt', sha256: hash };
const times = Array.from({ length: 8 }, (_, index) => index * 33_333);
const wrist = [101, 102, 104, 112, 134, 147, 150, 151];
const point = (x: number, y = 80) => ({ x, y });

const source = {
  schemaVersion: 1, sourceSha256: hash, width: 640, height: 360,
  models: { pose: model, shuttle: model },
  frames: times.map((_, index) => ({
    frame: index,
    players: [{
      center: point(100, 100), height: 100,
      arms: { right: { shoulder: point(100), elbow: point(105), wrist: point(wrist[index]), confidence: 0.9 } },
    }],
    shuttles: index < 3 ? [] : [{ ...point(113 + (index - 3) * 13), confidence: 0.9 }],
  })),
};

function compare(data: unknown) {
  return yoloContactVariants(readYoloObservations(data, hash, 640, 360, times), directionChangeCandidates);
}

it('keeps pose, shuttle and fused contact proposals independently selectable', () => {
  const baseline = compare(source);
  expect(baseline['yolo-pose']?.length).toBeGreaterThan(0);
  expect(baseline['yolo-shuttle']).toEqual([99_999]);
  expect(baseline['yolo-pose-shuttle']).toEqual([99_999]);
  const poseOnly = compare({ ...source, models: { pose: model } });
  expect(Object.keys(poseOnly)).toEqual(['yolo-pose']);
  expect(poseOnly['yolo-pose']).toEqual(baseline['yolo-pose']);
  const shuttleOnly = compare({ ...source, models: { shuttle: model } });
  expect(shuttleOnly).toEqual({ 'yolo-shuttle': baseline['yolo-shuttle'] });
});

it('can fuse pose with an external full-frame trajectory without a YOLO shuttle model', () => {
  const evidence = readYoloObservations({ ...source, models: { pose: model } }, hash, 640, 360, times);
  const trajectory = source.frames.flatMap(({ frame, shuttles }) =>
    shuttles.map((shuttle) => ({ ...shuttle, timeUs: times[frame] })));
  expect(yoloContactVariants(evidence, directionChangeCandidates, trajectory)).toEqual({
    'yolo-pose': compare(source)['yolo-pose'],
    'trajectory-yolo-pose': [99_999],
  });
});

it('requires a nearby wrist motion when fusing a shuttle departure', () => {
  const otherCourt = source.frames.map((frame) => ({
    ...frame,
    shuttles: frame.shuttles.map(({ x, ...shuttle }) => ({ ...shuttle, x: x + 240 })),
  }));
  expect(compare({ ...source, frames: otherCourt })).toMatchObject({
    'yolo-shuttle': [99_999], 'yolo-pose-shuttle': [],
  });
});

it('compensates for full-body translation before reporting arm motion', () => {
  const frames = source.frames.map((frame, index) => {
    const offset = index * 8;
    return { ...frame, players: [{ center: point(100 + offset, 100), height: 100, arms: {
      right: { shoulder: point(100 + offset), elbow: point(105 + offset), wrist: point(115 + offset), confidence: 0.9 },
    } }] };
  });
  expect(compare({ ...source, frames })).toMatchObject({ 'yolo-pose': [], 'yolo-pose-shuttle': [] });
});

it('rejects mismatched evidence and gapped decoded frame ordinals', () => {
  expect(() => readYoloObservations(source, 'b'.repeat(64), 640, 360, times)).toThrow('recording SHA-256');
  expect(() => compare({ ...source, frames: [source.frames[1], source.frames[3]] })).toThrow('contiguous');
});
