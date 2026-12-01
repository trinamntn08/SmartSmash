import { describe, expect, it } from 'vitest';
import { scorePlayerMovement, type PlayerLabels, type PlayerObservation } from '../../scripts/player-benchmark';

const sourceSha256 = 'a'.repeat(64);
const dimensions = { width: 640, height: 480 };
const label = (id: string, x: number) => ({ id, image: { x, y: 120 }, court: { x: 2, y: 3 } });
const player = (track: string, x: number, distanceM = 4.5, coveragePercent = 75) => ({
  track, image: { x, y: 120 }, court: { x: 2.2, y: 3 }, distanceM, coveragePercent,
});
const observation = (frameNumber: number, players: PlayerObservation['players']): PlayerObservation => ({
  ...dimensions, frameId: `${sourceSha256}:1:${frameNumber - 1}`, frameNumber, timeUs: frameNumber * 30_000, players,
});
const labels: PlayerLabels = {
  ...dimensions, schemaVersion: 1, sourceSha256, matchMaxPx: 20,
  frames: [{ frameNumber: 10, timeUs: 300_000, players: [label('walker', 100)] }],
};

describe('player movement benchmark', () => {
  it('matches as many references as possible without reusing a track', () => {
    const withTwo = { ...labels, frames: [{ ...labels.frames[0], players: [label('one', 100), label('two', 121)] }] };
    const result = scorePlayerMovement(withTwo, [observation(10, [player('A', 105), player('B', 80)])], 10);
    expect(result.frames[0].matches.map(({ id, track }) => [id, track])).toEqual([['one', 'B'], ['two', 'A']]);
    expect(result.sampledCoverage).toBe(1);
    expect(result.pixels).toEqual({ count: 2, median: 18, p90: 20 });
    expect(result.metres.median).toBeCloseTo(0.2);
  });

  it('keeps withheld positions and empty reference denominators explicit', () => {
    const withheld = scorePlayerMovement(labels, [observation(10, [{ ...player('A', 100), image: null }])], 10);
    expect(withheld.eligible).toBe(1);
    expect(withheld.sampledCoverage).toBe(0);
    expect(withheld.pixels).toEqual({ count: 0, median: null, p90: null });
    const empty = { ...labels, frames: [{ ...labels.frames[0], players: [] }] };
    expect(scorePlayerMovement(empty, [observation(10, [])], 10).sampledCoverage).toBeNull();
  });

  it('compares the final distance with the measured route and retains coverage', () => {
    const route = { ...labels, route: { id: 'walker', distanceM: 6 } };
    const result = scorePlayerMovement(route, [observation(10, [player('A', 100)]), observation(20, [player('A', 150)])], 20);
    expect(result.route).toEqual({ measuredM: 6, track: 'A', reportedM: 4.5, reportedCoveragePercent: 75,
      signedDifferenceM: -1.5, outcome: 'partial-coverage' });
  });

  it('reports observed track changes and withholds a distance comparison across them', () => {
    const route = { ...labels, route: { id: 'walker', distanceM: 6 },
      frames: [...labels.frames, { frameNumber: 20, timeUs: 600_000, players: [label('walker', 120)] }] };
    const result = scorePlayerMovement(route, [observation(10, [player('A', 100)]), observation(20, [player('B', 120)])], 20);
    expect(result.trackChanges).toEqual([{ id: 'walker', frameNumber: 20, from: 'A', to: 'B' }]);
    expect(result.route).toMatchObject({ outcome: 'track-changed', reportedM: null, signedDifferenceM: null });
  });

  it('rejects source, presentation time and image size mismatches', () => {
    const frame = observation(10, [player('A', 100)]);
    expect(() => scorePlayerMovement({ ...labels, sourceSha256: 'b'.repeat(64) }, [frame], 10)).toThrow('different recordings');
    expect(() => scorePlayerMovement(labels, [{ ...frame, timeUs: 300_001 }], 10)).toThrow('mismatched replay observation');
    expect(() => scorePlayerMovement(labels, [{ ...frame, width: 641 }], 10)).toThrow('different image sizes');
  });
});
