import { expect, it } from 'vitest';
import type { Point, Quad } from '../../src/geometry/projective';
import { playerMovementAt } from '../../src/rally/court';
import { assemblePlayerTracks, createPlayerTracker, type PlayerDetection, type PlayerDetectionFrame } from '../../src/rally/player-tracker';

const corners: Quad<Point> = [{ x: 0, y: 0 }, { x: 6.1, y: 0 }, { x: 6.1, y: 13.4 }, { x: 0, y: 13.4 }];

function player(x: number, y: number, shirt: PlayerDetection['shirt']): PlayerDetection {
  return { groundPx: { x, y }, shirt, confidence: 0.95 };
}

it('keeps near-side movement gaps and excludes far-side and adjacent players', () => {
  const frames: PlayerDetectionFrame[] = Array.from({ length: 25 }, (_, index) => {
    const near = (index < 8 || index >= 15) ? [player(0.75 + index * 0.1625, 3, [0.15, 0.2, 0.8])] : [];
    return {
      frameId: `frame-${index}`, timeUs: 125_000 * index,
      players: [
        ...near,
        player(2 + 0.03 * (-1) ** index, 5.5, [0.65, 0.72, 0.1]),
        player(0.35 + index * 0.1, 9, [0.9, 0.1, 0.1]),
        player(8, 3, null),
      ],
    };
  });

  const result = assemblePlayerTracks(corners, frames, 0, 3_000_000);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  const [moving, stationary] = playerMovementAt(result.tracks, result.startUs, result.endUs);
  expect(result.tracks.tracks.map(({ id }) => id)).toEqual(['1', '2']);
  expect(moving.distanceM).toBeCloseTo(2.6);
  expect(moving.coverage).toBeCloseTo(2 / 3);
  expect(stationary.distanceM).toBeCloseTo(0);
  expect(stationary.coverage).toBeCloseTo(1);
  expect(playerMovementAt(result.tracks, result.startUs, 1_375_000)[0].pointM).toBeNull();
});

it('leaves tracking unavailable when only far-side players are visible', () => {
  const frames: PlayerDetectionFrame[] = Array.from({ length: 17 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 125_000 * index,
    players: [player(1 + index * 0.1, 7.1, [0.9, 0.1, 0.1]), player(5 - index * 0.1, 11, [0.1, 0.9, 0.1])],
  }));
  expect(assemblePlayerTracks(corners, frames, 0, 2_000_000)).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });
});

it('follows two differently dressed teammates through a crossing', () => {
  const frames: PlayerDetectionFrame[] = Array.from({ length: 17 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 125_000 * index,
    players: [player(1 + index * 0.21, 3, [0.9, 0.9, 0.9]), player(4.6 - index * 0.21, 3.36, [0.12, 0.1, 0.1])],
  }));
  const result = assemblePlayerTracks(corners, frames, 0, 2_000_000);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  const [white, black] = playerMovementAt(result.tracks, result.startUs, result.endUs);
  expect(white.pointM?.x).toBeCloseTo(4.36);
  expect(black.pointM?.x).toBeCloseTo(1.24);
});

it('reports insufficient evidence for intermittent detections with no measurable track', () => {
  const frame = { frameId: 'frame-0', timeUs: 0, players: [player(2, 3, null)] };
  expect(assemblePlayerTracks(corners, [frame], 0, 3_000_000)).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });
});

it('publishes a supported prefix without changing the final tracks or extending a preview past the analyzed frames', () => {
  const frames: PlayerDetectionFrame[] = Array.from({ length: 17 }, (_, index) => ({
    frameId: 'frame-' + index, timeUs: 125_000 * index,
    players: [player(1 + index * 0.1, 3, [0.9, 0.9, 0.9])],
  }));
  const tracker = createPlayerTracker(corners, 0)!;
  for (const frame of frames.slice(0, 5)) tracker.addFrame(frame);
  expect(tracker.snapshot(500_000)).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });

  tracker.addFrame(frames[5]);
  const preview = tracker.snapshot(625_000);
  expect(preview.status).toBe('tracked');
  if (preview.status !== 'tracked') return;
  expect(playerMovementAt(preview.tracks, preview.startUs, 625_000)[0].pointM?.x).toBeCloseTo(1.5);
  expect(playerMovementAt(preview.tracks, preview.startUs, 750_000)[0].pointM).toBeNull();

  for (const frame of frames.slice(6)) tracker.addFrame(frame);
  expect(tracker.snapshot(2_000_000)).toEqual(assemblePlayerTracks(corners, frames, 0, 2_000_000));
  expect(playerMovementAt(preview.tracks, preview.startUs, 750_000)[0].pointM).toBeNull();
});
