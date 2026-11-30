import { describe, expect, it } from 'vitest';
import { distance, projectPoint, type Point } from '../../src/geometry/projective';
import { findCourtOffset } from '../../src/analysis/court/court-alignment';
import { calibrateCourt, courtMidpointY } from '../../src/analysis/court/court-geometry';
import { findActiveCourt } from '../../src/analysis/court/find-active-court';
import { createPlayerTracker } from '../../src/analysis/players/assemble-player-tracks';

const width = 480;
const height = 270;
const widthM = 6.1;
const lengthM = 13.4;
const cameraDepth = 7.8;
const downwardAngle = 0.34;

function behindCourt(x: number, y: number, cameraX: number, z = 0): Point {
  const depth = y + cameraDepth;
  const elevation = 4.9 - z;
  const cameraZ = depth * Math.cos(downwardAngle) + elevation * Math.sin(downwardAngle);
  const cameraY = elevation * Math.cos(downwardAngle) - depth * Math.sin(downwardAngle);
  return { x: width / 2 + 315 * (x - cameraX) / cameraZ, y: height / 2 + 315 * cameraY / cameraZ };
}

function drawLine(image: Uint8Array, first: Point, second: Point) {
  const steps = Math.ceil(distance(first, second) * 2);
  for (let index = 0; index <= steps; index++) {
    const x = Math.round(first.x + (second.x - first.x) * index / steps);
    const y = Math.round(first.y + (second.y - first.y) * index / steps);
    if (x >= 1 && x < width - 1 && y >= 1 && y < height - 1) {
      image[y * width + x] = 227;
      image[y * width + x + 1] = 227;
    }
  }
}

function courtFixture(starts: readonly number[], cameraX: number, activeCourt?: number) {
  const background = new Uint8Array(width * height).fill(72);
  for (const start of starts) {
    const toImage = (x: number, y: number) => behindCourt(x + start, y, cameraX);
    for (const x of [0, 0.46, 5.64, 6.1]) drawLine(background, toImage(x, 0), toImage(x, lengthM));
    for (const y of [0, 0.76, 4.72, 8.68, 12.64, 13.4]) drawLine(background, toImage(0, y), toImage(widthM, y));
    drawLine(background, toImage(3.05, 0), toImage(3.05, 4.72));
    drawLine(background, toImage(3.05, 8.68), toImage(3.05, 13.4));
  }
  const samples = Array.from({ length: 9 }, (_, index) => {
    const image = background.slice();
    if (activeCourt === undefined) return image;
    for (const courtY of [2.4, 10.5]) {
      const feet = behindCourt(activeCourt + 1 + index / 2, courtY + (index % 3) * 0.65, cameraX);
      const head = behindCourt(activeCourt + 1 + index / 2, courtY + (index % 3) * 0.65, cameraX, 1.7);
      const x = Math.round(feet.x);
      for (let y = Math.round(head.y); y <= Math.round(feet.y); y++) {
        image.fill(164, y * width + x - 7, y * width + x + 7);
      }
    }
    return image;
  });
  return { width, height, samples };
}

function expectCourt(result: ReturnType<typeof findActiveCourt>, startsAt: number, cameraX: number) {
  expect(result.status).toBe('detected');
  if (result.status !== 'detected') return;
  const expected = [[0, 0], [widthM, 0], [widthM, lengthM], [0, lengthM]]
    .map(([x, y]) => behindCourt(x + startsAt, y, cameraX));
  expect(Math.max(...result.corners.map((point, index) => distance(point, expected[index])))).toBeLessThan(6);
  expect(result.lines).toHaveLength(12);
}

function floorColors(image: Uint8Array) {
  const color = new Uint8ClampedArray(image.length * 4);
  image.forEach((value, pixel) => {
    const floor = pixel >= width * 90 && value === 72;
    color.set(floor ? [46, 79, 113, 255] : [value, value, value, 255], pixel * 4);
  });
  return color;
}

function translate(image: Uint8Array, dx: number, dy: number) {
  const translated = new Uint8Array(image.length).fill(72);
  for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++) {
    const left = Math.max(0, -dx);
    const right = Math.min(width, width - dx);
    translated.set(image.subarray(y * width + left, y * width + right), (y + dy) * width + left + dx);
  }
  return translated;
}

describe('automatic court fitting', () => {
  it('fits the full doubles layout from the original pixels', () => {
    const result = findActiveCourt(courtFixture([0], 3.05, 0));
    expectCourt(result, 0, 3.05);
    expect(result).not.toHaveProperty('netY');
    expect(result).not.toHaveProperty('net');
  }, 15_000);

  it.each([
    { view: 'centered', cameraX: 3.05, netY: 7.20 },
    { view: 'rear corner', cameraX: -0.5, netY: 6.20 },
  ])('improves near-net player classification in a $view view with a biased floor midpoint', ({ cameraX, netY }) => {
    const fixture = courtFixture([0], cameraX);
    const left = behindCourt(0, netY, cameraX, 1.55);
    const right = behindCourt(widthM, netY, cameraX, 1.55);
    for (const [index, sample] of fixture.samples.entries()) {
      drawLine(sample, left, right);
      // The posts are hidden in a minority of the sampled frames.
      if (index >= 3) {
        drawLine(sample, behindCourt(0, netY, cameraX), left);
        drawLine(sample, behindCourt(widthM, netY, cameraX), right);
      }
    }
    const result = findActiveCourt(fixture);
    expect(result.status).toBe('detected');
    if (result.status !== 'detected') return;
    expect(result.netY).toBeDefined();
    expect(result.net).toBeDefined();
    const netPoints = [behindCourt(0, netY, cameraX), left, right, behindCourt(widthM, netY, cameraX)];
    expect(Math.max(...result.net!.map((point, index) => distance(point, netPoints[index])))).toBeLessThan(5);
    const mapToCourt = calibrateCourt(result.corners)!;
    const trueMidpoint = projectPoint(mapToCourt, behindCourt(widthM / 2, netY, cameraX))!.y;
    expect(Math.abs(result.netY! - trueMidpoint)).toBeLessThan(0.20);

    const expectedNear = netY > courtMidpointY;
    const testY = (netY + courtMidpointY) / 2;
    const { corners } = result;
    function includesPlayer(cutoff?: number) {
      const tracker = createPlayerTracker(corners, 0, { netY: cutoff })!;
      for (let index = 0; index <= 8; index++) {
        tracker.addFrame({
          frameId: String(index),
          timeUs: index * 250_000,
          players: [{ groundPx: behindCourt(2 + index * 0.1, testY, cameraX), confidence: 0.95, shirt: null }],
        });
      }
      return tracker.snapshot(2_000_000, true).status === 'tracked';
    }
    expect(includesPlayer()).toBe(!expectedNear);
    expect(includesPlayer(result.netY)).toBe(expectedNear);
  }, 15_000);

  it('keeps the floor cutoff when the tape is visible but a post base is hidden', () => {
    const cameraX = 3.05;
    const fixture = courtFixture([0], cameraX);
    const netY = 7.20;
    for (const sample of fixture.samples) {
      const left = behindCourt(0, netY, cameraX, 1.55);
      const right = behindCourt(widthM, netY, cameraX, 1.55);
      drawLine(sample, left, right);
      drawLine(sample, behindCourt(0, netY, cameraX), left);
      drawLine(sample, behindCourt(widthM, netY, cameraX, 0.65), right);
    }
    const result = findActiveCourt(fixture);
    expectCourt(result, 0, cameraX);
    expect(result).not.toHaveProperty('netY');
    expect(result).not.toHaveProperty('net');
  }, 15_000);

  it('fits dark markings and keeps their contrast when aligning replay frames', () => {
    const fixture = courtFixture([0], 3.05, 0);
    const samples = fixture.samples.map((image) => image.map((value) => 255 - value));
    const color = Uint8ClampedArray.from({ length: width * height * 4 }, (_, index) => {
      const channel = index % 4;
      const value = samples[0][Math.floor(index / 4)];
      return channel === 3 ? 255 : value + [15, 0, -18][channel];
    });
    const result = findActiveCourt({ ...fixture, samples, color });
    expectCourt(result, 0, 3.05);
    if (result.status !== 'detected' || !result.alignment) throw new Error('Expected a dark-line alignment.');
    expect(result.alignment.darkMarkings).toBe(true);
    const original = findCourtOffset(result.alignment, samples[4]);
    const shifted = findCourtOffset(result.alignment, translate(samples[4], 8, -5));
    expect(original).not.toBeNull();
    expect(shifted).not.toBeNull();
    expect(distance({ x: shifted!.x - original!.x, y: shifted!.y - original!.y }, { x: 8, y: -5 })).toBeLessThan(2);
  }, 15_000);

  it('uses the complete dark court when a partial bright layout also passes the fit checks', () => {
    const cameraX = 6.8;
    const fixture = courtFixture([0], cameraX, 0);
    const bright = new Uint8Array(width * height);
    const toImage = (x: number, y: number) => behindCourt(x + 7.5, y, cameraX);
    for (const x of [0, 0.46, 6.1]) drawLine(bright, toImage(x, 0), toImage(x, lengthM));
    for (const y of [0, 0.76, 13.4]) drawLine(bright, toImage(0, y), toImage(widthM, y));
    const samples = fixture.samples.map((image) => image.map((value, pixel) => {
      if (bright[pixel]) return 240;
      if (value === 227) return 34;
      return value === 164 ? 106 : 167;
    }));
    const color = Uint8ClampedArray.from({ length: width * height * 4 }, (_, index) =>
      index % 4 === 3 ? 255 : samples[0][Math.floor(index / 4)]);
    const input = { ...fixture, samples, color };
    const brightFirst = findActiveCourt(input);
    expect(brightFirst.status).toBe('detected');
    expect(brightFirst).not.toHaveProperty('alignment.darkMarkings');

    const checked = findActiveCourt(input, { checkWeakBrightFit: true });
    expectCourt(checked, 0, cameraX);
    expect(checked).toHaveProperty('alignment.darkMarkings', true);
  }, 15_000);

  it('selects the court with activity and abstains when two courts are equally plausible', () => {
    const starts = [0, 7.5];
    const cameraX = 6.8;
    expectCourt(findActiveCourt(courtFixture(starts, cameraX, 0)), 0, cameraX);
    expect(findActiveCourt(courtFixture(starts, cameraX))).toEqual({ status: 'unavailable', reason: 'ambiguous-court' });
  }, 15_000);

  it('leaves the outline unavailable after a camera cut', () => {
    const fixed = courtFixture([0], 3.05);
    const differentAngle = courtFixture([0], 0.35);
    const color = floorColors(fixed.samples[0]);
    fixed.samples[fixed.samples.length - 1] = differentAngle.samples[0];
    expect(findActiveCourt({ ...fixed, color })).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });
  }, 15_000);

  it('recovers the same marked court after a small change in framing', () => {
    const fixed = courtFixture([0], 3.05, 0);
    const color = floorColors(fixed.samples[0]);
    fixed.samples[0] = translate(fixed.samples[0], 10, -6);
    fixed.samples[1] = translate(fixed.samples[1], 10, -6);

    const result = findActiveCourt({ ...fixed, color });
    expectCourt(result, 0, 3.05);
    expect(result.status === 'detected' && result.alignment).toBeTruthy();
    if (result.status !== 'detected' || !result.alignment) return;
    const shifted = findCourtOffset(result.alignment, fixed.samples[0]);
    const original = findCourtOffset(result.alignment, fixed.samples[4]);
    expect(shifted).not.toBeNull();
    expect(original).not.toBeNull();
    expect(distance({ x: shifted!.x - original!.x, y: shifted!.y - original!.y }, { x: 10, y: -6 })).toBeLessThan(2);
    expect(findCourtOffset(result.alignment, new Uint8Array(width * height).fill(72))).toBeNull();
  }, 15_000);

  it('abstains when a recording has insufficient court markings', () => {
    const image = new Uint8Array(width * height).fill(72);
    drawLine(image, { x: 90, y: 271 }, { x: 500, y: 264 });
    drawLine(image, { x: 140, y: 170 }, { x: 502, y: 290 });
    expect(findActiveCourt({ width, height, samples: [image, image] })).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });
  });
});
