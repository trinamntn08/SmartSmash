import { expect, it } from 'vitest';
import { createStageRegistry, type DetectedCourt, type FlowSource, type IndexedFrame, type ShuttleTrackSample } from '../../src/analysis/badminton';
import type { FlightAnalysis } from '../../src/analysis/badminton/flight';

const source: FlowSource = {
  sourceSha256: 'a'.repeat(64), trackId: 1, byteLength: 100, framingId: 'original', width: 1920, height: 1080,
  codec: 'avc1', playbackOffsetUs: 0, timeBase: { numerator: 1, denominator: 1_000_000 },
};

// Independent camera and 0.1 ms midpoint integration. Local axes are right, into court, up.
function recording({ side = false, drag = true, crossing = true, lateral = 0, noise = 0, downward = 4.7 } = {}) {
  const pitch = .24;
  const project = (x: number, y: number, z: number) => {
    const right = side ? y - 6.7 : x - 3.05;
    const ahead = side ? 14 - x : y + 7;
    const scale = 1160 / (Math.cos(pitch) * ahead + Math.sin(pitch) * (4 - z));
    return { x: 960 + scale * right, y: 540 + scale * (Math.cos(pitch) * (4 - z) - Math.sin(pitch) * ahead) };
  };
  const court: DetectedCourt = {
    status: 'detected', lines: [],
    corners: [project(0,0,0), project(6.1,0,0), project(6.1,13.4,0), project(0,13.4,0)],
    net: [project(0,6.7,0), project(0,6.7,1.55), project(6.1,6.7,1.55), project(6.1,6.7,0)],
  };
  const flight: ShuttleTrackSample[] = [];
  let x = 2.4, y = 1.1, z = 3, vx = lateral, vy = crossing ? 36 : 8, vz = -downward;
  const dt = 0.0001;
  for (let i = 0; i <= (drag ? 4800 : 2400) && z >= 0; ++i) {
    if (i % 80 === 0) {
      const px = project(x, y, z);
      const offset = { x: Math.sin(i / 200), y: 1 };
      flight.push({ frameId: 'f' + i, segment: 1, timeUs: 100 * i, cutBefore: false, offset,
        point: { x: px.x + offset.x + noise * Math.sin(i), y: px.y + offset.y + noise * Math.cos(i) } });
    }
    const a = drag ? 9.81 * Math.hypot(vx, vy, vz) / 6.7 ** 2 : 0;
    const dx = -a * vx * dt, dy = -a * vy * dt, dz = -(a * vz + 9.81) * dt;
    x += dt * (vx + dx / 2);
    y += dt * (vy + dy / 2);
    z += dt * (vz + dz / 2);
    vx += dx;
    vy += dy;
    vz += dz;
  }
  return { court, flight };
}

async function run(model: string, { flight, court } = recording(), signal = new AbortController().signal, foreign = false) {
  const stage = createStageRegistry(() => { throw Error('Should consume supplied evidence'); })
    .get('flight.fit')?.algorithms.get(model);
  expect(stage, 'must offer a runnable ' + model + ' model').toBeDefined();
  const frames: IndexedFrame[] = flight.map(({ frameId: id, timeUs: presentationUs }, ordinal) => ({
    id, ordinal, presentationUs, captureUs: null, segmentId: null, ptsTicks: presentationUs, dtsTicks: presentationUs,
    durationTicks: 8_000, sync: ordinal === 0, exposure: 'uncertain', issues: [],
  }));
  const inputs = foreign ? { flight, court, contacts:[{ frameId:'other',timeUs:160000,earliestUs:150000,latestUs:170000,
    side:null,kind:'return',confidence:'high',evidence:[] }] } : { flight, court };
  const outcome = await stage!.run(inputs, stage!.settings({}), { source, frames, signal, onProgress() {} });
  if (outcome.status !== 'ok') throw new Error(outcome.reason);
  return outcome.value as FlightAnalysis;
}

it('cannot split a flight with a contact from another source',async()=>{
  await expect(run('drag', recording(), undefined, true)).rejects.toThrow(/contact/i);
});

it.each(['gravity', 'drag', 'net-plane', 'planar'])('recovers a known %s trajectory in SmartFlow', async model => {
  const fixture = recording({ side: model === 'planar', drag: model !== 'gravity', lateral: model === 'planar' ? 0 : 1.2 });
  const result = await run(model, fixture);
  expect(result.camera.focalPx).toBeCloseTo(1160, 3);
  expect(result.qualification).toBe('development');
  const [hit] = result.flights;
  expect(hit.reason).toBeNull();
  expect(hit.residualPx).toBeLessThan(0.5);
  expect(hit.samples).toHaveLength(fixture.flight.length);
  expect(hit.samples[0].speedKmh).toBeCloseTo(131, -1);
  expect(hit.samples[0].heightM).toBeCloseTo(3, 1);
  expect(hit.samples[0].point.x).toBeCloseTo(fixture.flight[0].point!.x, 0);
  expect(hit.angleDeg).toBeCloseTo(7.43, 0);
  expect(hit.clearanceM).toBeGreaterThan(0);
  expect(hit.landingM).toBeNull();
});

it('declines impossible cameras and never projects a floor homography directly into height', async () => {
  const { court, flight } = recording();
  await expect(run('drag', { flight, court: { ...court, corners: [
    { x: 5, y: 8 }, { x: 95, y: 8 }, { x: 95, y: 4 }, { x: 5, y: 4 },
  ] } })).rejects.toThrow(/camera/i);
  await expect(run('drag', { flight, court: { ...court, net: court.corners } })).rejects.toThrow(/camera/i);
});

it('preserves gaps, segmentation, weak tracks and unsupported crossings as abstentions', async () => {
  const { court, flight } = recording();
  const fragmented = flight.slice(0, 21).map((sample, i) => ({ ...sample, cutBefore: i === 9, segment: i < 15 ? 1 : 2 }));
  const cuts = await run('drag', { court, flight: fragmented });
  expect(cuts.flights).toHaveLength(3);
  expect(cuts.flights.every(s => s.reason && !s.samples.length)).toBe(true);
  for (const fixture of [recording({ crossing: false, downward: 0 }), recording({ downward: 12 })]) {
    const result = await run('net-plane', fixture);
    expect(result.flights[0].reason).toBeTruthy();
    expect(result.flights[0].samples).toHaveLength(0);
  }
  expect((await run('planar')).flights[0].reason).toMatch(/side/i);
});

it('keeps observations tied to their source, tolerates small noise and responds to cancellation', async () => {
  const fixture = recording({ noise: .2, lateral: .7 });
  const [hit] = (await run('drag', fixture)).flights;
  expect(hit.reason).toBeNull();
  expect(hit.samples.map(s => s.frameId)).toEqual(fixture.flight.map(s => s.frameId));
  expect(hit.samples.at(-1)!.speedKmh).toBeLessThan(hit.samples[0].speedKmh);
  expect(hit.residualPx).toBeLessThan(1);
  await expect(run('drag', fixture, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
});

it('rejects a side-on cross-court track even when the planar pixel residual alone looks small', async () => {
  const [hit] = (await run('planar', recording({ side: true, lateral: 8, downward: 4 }))).flights;
  expect(hit.reason).toBeTruthy();
  expect(hit.samples).toHaveLength(0);
});
