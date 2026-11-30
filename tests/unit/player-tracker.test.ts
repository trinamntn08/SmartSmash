import { expect, it, vi } from 'vitest';
import type { Point, Quad } from '../../src/geometry/projective';
import { playerMovementAt } from '../../src/analysis/players/player-movement';
import { createPlayerIdentityMatcher, defaultPlayerIdentityTuning } from '../../src/analysis/players/player-identity';
import { assemblePlayerTracks, createPlayerTracker, type PlayerDetection, type PlayerDetectionFrame } from '../../src/analysis/players/assemble-player-tracks';

const corners: Quad<Point> = [{ x: 0, y: 0 }, { x: 6.1, y: 0 }, { x: 6.1, y: 13.4 }, { x: 0, y: 13.4 }];

function player(x: number, y: number, shirt: PlayerDetection['shirt']): PlayerDetection {
  return { groundPx: { x, y }, shirt, confidence: 0.95 };
}

it('keeps near-side movement gaps and excludes far-side and adjacent players', () => {
  const frames: PlayerDetectionFrame[] = Array.from({ length: 25 }, (_, index) => {
    const x = 0.75 + index * 0.1625;
    const near = (index < 8 || index >= 15) ? [{
      ...player(x, 3, [0.15, 0.2, 0.8]), headPx: { x, y: 1.8 - index * 0.1 },
    }] : [];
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
  const [between] = playerMovementAt(result.tracks, result.startUs, 62_500);
  expect(between.headPx?.x).toBeCloseTo(0.83125);
  expect(between.headPx?.y).toBeCloseTo(1.75);
  const [occluded] = playerMovementAt(result.tracks, result.startUs, 1_375_000);
  expect(occluded.pointM).toBeNull();
  expect(occluded.headPx).toBeUndefined();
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

it('keeps matching-shirt identities after an occlusion when the legwear distinguishes them', () => {
  const shirt = [0.68, 0.86, 0.77] as const;
  const shorts = (x: number): PlayerDetection => ({ ...player(x, 3, shirt), legDarkness: 0.01 });
  const leggings = (x: number): PlayerDetection => ({ ...player(x, 3.1, shirt), legDarkness: 0.23 });
  const frames: PlayerDetectionFrame[] = Array.from({ length: 24 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 166_667 * index,
    players: index < 10 ? [shorts(1.8), leggings(4.2)] : index === 10 ? [shorts(2.65), leggings(3.35)]
      : index === 11 ? [] : [shorts(3.95), leggings(2.05)],
  }));
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  const [one, two] = playerMovementAt(result.tracks, result.startUs, frames[13].timeUs);
  expect(one.pointM?.x).toBeCloseTo(3.95);
  expect(two.pointM?.x).toBeCloseTo(2.05);
});

it('leaves a measurement gap when a merged detection could be either teammate', () => {
  const shirt = [0.68, 0.86, 0.77] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 21 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 166_667 * index,
    players: index === 10 ? [player(3, 3, shirt)] :
      index < 10 ? [player(2.2, 3, shirt), player(3.8, 3, shirt)] : [player(1.6, 3, shirt), player(4.4, 3, shirt)],
  }));
  const matcher = createPlayerIdentityMatcher();
  const recordAppearance = vi.fn(matcher.recordAppearance);
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs, () => ({ ...matcher, recordAppearance }));
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  const hidden = playerMovementAt(result.tracks, result.startUs, frames[10].timeUs);
  expect(hidden.map(({ pointM }) => pointM)).toEqual([null, null]);
  expect(recordAppearance.mock.calls.map(([, observation]) => observation.timeUs)).not.toContain(frames[10].timeUs);
  expect(playerMovementAt(result.tracks, result.startUs, frames[11].timeUs).map(({ pointM }) => pointM?.x))
    .toEqual([expect.closeTo(1.6), expect.closeTo(4.4)]);
  expect(playerMovementAt(result.tracks, result.startUs, result.endUs).map(({ distanceM }) => distanceM))
    .toEqual([expect.closeTo(0), expect.closeTo(0)]);
});

it('seeds a second identity only when the established player is also observed', () => {
  const shirt = [0.8, 0.8, 0.8] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 24 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 166_667 * index,
    players: index < 8 ? [player(1, 3, shirt)] : index === 8 ? [player(3.5, 3, shirt)] :
      [player(1, 3, shirt), player(4.8, 3, shirt)],
  }));
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  expect(result.tracks.tracks[1].marks[0].time).toBe(frames[9].timeUs);
  expect(playerMovementAt(result.tracks, 0, frames[9].timeUs).map(({ pointM }) => pointM?.x))
    .toEqual([expect.closeTo(1), expect.closeTo(4.8)]);
});

it('leaves a gap when a stale track competes for a recently observed teammate', () => {
  const shirt = [0.8, 0.8, 0.8] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 24 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 166_667 * index,
    players: index === 12 ? [player(2.45, 3, shirt)] : [
      player(1.3, 3, shirt), ...(index <= 6 || index >= 13 ? [player(4, 3, shirt)] : []),
    ],
  }));
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  expect(playerMovementAt(result.tracks, 0, frames[12].timeUs).map(({ pointM }) => pointM)).toEqual([null, null]);
  expect(playerMovementAt(result.tracks, 0, frames[13].timeUs).map(({ pointM }) => pointM?.x))
    .toEqual([expect.closeTo(1.3), expect.closeTo(4)]);
});

it('preserves IDs across a same-team cut and gives a different near-side lineup its own IDs', () => {
  const green = [0.55, 0.83, 0.72] as const;
  const white = [0.84, 0.84, 0.85] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 90 }, (_, index) => {
    const shirt = index >= 35 && index < 65 ? white : green;
    const crossed = index >= 11;
    return {
      frameId: `frame-${index}`, timeUs: 200_000 * index, cutBefore: [11, 35, 65].includes(index),
      players: [
        { ...player(crossed ? 4 : 1, 3, shirt), legDarkness: 0.05 },
        { ...player(crossed ? 1 : 4, 3, shirt), legDarkness: 0.25 },
      ],
    };
  });
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  const present = (index: number) => playerMovementAt(result.tracks, result.startUs, frames[index].timeUs)
    .filter(({ pointM }) => pointM).map(({ id }) => id);
  expect(present(20)).toEqual(['1', '2']);
  expect(playerMovementAt(result.tracks, result.startUs, frames[11].timeUs).map(({ pointM }) => pointM?.x))
    .toEqual([expect.closeTo(4), expect.closeTo(1), undefined, undefined]);
  expect(present(50)).toEqual(['3', '4']);
  expect(present(80)).toEqual(['1', '2']);
  expect(playerMovementAt(result.tracks, result.startUs, 2_100_000).every(({ pointM }) => !pointM)).toBe(true);
  expect(playerMovementAt(result.tracks, result.startUs, result.endUs).map(({ distanceM }) => distanceM))
    .toEqual([expect.closeTo(0), expect.closeTo(0), expect.closeTo(0), expect.closeTo(0)]);
});

it('waits for distinguishing appearance when teammates reappear after a cut', () => {
  const shirt = [0.68, 0.86, 0.77] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 30 }, (_, index) => ({
    frameId: `frame-${index}`, timeUs: 200_000 * index, cutBefore: index === 10,
    players: [
      { ...player(index < 10 ? 1 : 4, 3, shirt), legDarkness: index >= 10 && index < 15 ? null : 0.05 },
      { ...player(index < 10 ? 4 : 1, 3, shirt), legDarkness: index >= 10 && index < 15 ? null : 0.25 },
    ],
  }));
  const createMatcher = () => createPlayerIdentityMatcher({
    ...defaultPlayerIdentityTuning,
    legwear: { ...defaultPlayerIdentityTuning.legwear, reentryAdvantage: 0.12 },
  });
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs, createMatcher);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  expect(playerMovementAt(result.tracks, 0, frames[13].timeUs).map(({ pointM }) => pointM)).toEqual([null, null]);
  expect(playerMovementAt(result.tracks, 0, frames[16].timeUs).map(({ pointM }) => pointM?.x))
    .toEqual([expect.closeTo(4), expect.closeTo(1)]);
});

it('uses separate IDs when another team enters the near side after an absence in one continuous shot', () => {
  const green = [0.55, 0.83, 0.72] as const;
  const white = [0.84, 0.84, 0.85] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 35 }, (_, index) => {
    const shirt = index < 12 ? green : white;
    return {
      frameId: `frame-${index}`, timeUs: 200_000 * index,
      players: index >= 12 && index < 20 ? [] : [player(1, 3, shirt), player(4, 3, shirt)],
    };
  });
  const result = assemblePlayerTracks(corners, frames, 0, frames.at(-1)!.timeUs);
  expect(result.status).toBe('tracked');
  if (result.status !== 'tracked') return;
  const present = (index: number) => playerMovementAt(result.tracks, 0, frames[index].timeUs)
    .filter(({ pointM }) => pointM).map(({ id }) => id);
  expect(present(11)).toEqual(['1', '2']);
  expect(present(15)).toEqual([]);
  expect(present(21)).toEqual(['3', '4']);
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
  expect(tracker.snapshot(2_000_000, true)).toEqual(assemblePlayerTracks(corners, frames, 0, 2_000_000));
  expect(playerMovementAt(preview.tracks, preview.startUs, 750_000)[0].pointM).toBeNull();
});

it('waits for lineup evidence across a cut before publishing new player identities', () => {
  const green = [0.55, 0.83, 0.72] as const;
  const white = [0.84, 0.84, 0.85] as const;
  const frames: PlayerDetectionFrame[] = Array.from({ length: 36 }, (_, index) => {
    const shirt = index < 10 ? green : white;
    return { frameId: 'frame-' + index, timeUs: 200_000 * index, cutBefore: index === 10,
      players: [player(1, 3, shirt), player(4, 3, shirt)] };
  });
  const tracker = createPlayerTracker(corners, 0)!;
  for (const frame of frames.slice(0, 19)) tracker.addFrame(frame);
  expect(tracker.snapshot(frames[18].timeUs)).toMatchObject({ status: 'tracked', endUs: frames[9].timeUs });

  for (const frame of frames.slice(19)) tracker.addFrame(frame);
  const endUs = frames.at(-1)!.timeUs;
  const preview = tracker.snapshot(endUs);
  expect(preview).toMatchObject({ status: 'tracked', endUs });
  if (preview.status !== 'tracked') return;
  expect(playerMovementAt(preview.tracks, 0, frames[11].timeUs).filter(({ pointM }) => pointM).map(({ id }) => id))
    .toEqual(['3', '4']);
  expect(tracker.snapshot(endUs, true)).toEqual(assemblePlayerTracks(corners, frames, 0, endUs));
});
