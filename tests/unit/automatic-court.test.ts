import { describe, expect, it } from 'vitest';
import { distance, type Point } from '../../src/geometry/projective';
import { findActiveCourt } from '../../src/analysis/court/find-active-court';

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

describe('automatic court fitting', () => {
  it('fits the full doubles layout from the original pixels', () => {
    expectCourt(findActiveCourt(courtFixture([0], 3.05, 0)), 0, 3.05);
  }, 15_000);

  it('fits black markings on a light floor', () => {
    const fixture = courtFixture([0], 3.05, 0);
    const samples = fixture.samples.map((image) => image.map((pixel) => 255 - pixel));
    expectCourt(findActiveCourt({ ...fixture, samples }), 0, 3.05);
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
    fixed.samples[fixed.samples.length - 1] = differentAngle.samples[0];
    expect(findActiveCourt(fixed)).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });
  }, 15_000);

  it('abstains when a recording has insufficient court markings', () => {
    const image = new Uint8Array(width * height).fill(72);
    drawLine(image, { x: 90, y: 271 }, { x: 500, y: 264 });
    drawLine(image, { x: 140, y: 170 }, { x: 502, y: 290 });
    expect(findActiveCourt({ width, height, samples: [image, image] })).toEqual({ status: 'unavailable', reason: 'insufficient-evidence' });
  });
});
