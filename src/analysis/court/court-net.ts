import { projectPoint, type Matrix3, type Point, type Quad } from '../../geometry/projective';
import { estimateCourtCamera } from './court-camera';
import { courtMidpointY, doublesCourt } from './court-geometry';

const postHeightM = 1.55;

interface NetCandidate {
  readonly y: number;
  readonly points: Quad<Point>;
  readonly score: number;
}

function projectPostTop(transform: Matrix3, width: number, height: number) {
  const { focal } = estimateCourtCamera(transform, 1, width, height);
  const cx = width / 2;
  const cy = height / 2;
  const [a, b, c, d, e, f, g, h, i] = transform;
  const ax = (a - cx * g) / focal;
  const ay = (d - cy * g) / focal;
  const bx = (b - cx * h) / focal;
  const by = (e - cy * h) / focal;
  // Recover the up axis in camera space from the two fitted floor axes.
  const scale = (Math.hypot(ax, ay, g) + Math.hypot(bx, by, h)) / 2;
  const ux = (ay * h - g * by) / scale;
  const uy = (g * bx - ax * h) / scale;
  const uz = (ax * by - ay * bx) / scale;
  return (point: Point, postHeight: number) => projectPoint([
    a, b, c + postHeight * (focal * ux + cx * uz),
    d, e, f + postHeight * (focal * uy + cy * uz),
    g, h, i + postHeight * uz,
  ], point);
}

/** Project the standard net from the floor fit for the R&D viewer's estimated overlay. */
export function estimateCourtNet(transform: Matrix3, width: number, height: number): Quad<Point> | undefined {
  const topAt = projectPostTop(transform, width, height);
  const left = { x: 0, y: courtMidpointY };
  const right = { x: doublesCourt.widthM, y: courtMidpointY };
  const leftBase = projectPoint(transform, left);
  const rightBase = projectPoint(transform, right);
  const leftTop = topAt(left, postHeightM);
  const rightTop = topAt(right, postHeightM);
  if (!leftBase || !rightBase || !leftTop || !rightTop || rightBase.x - leftBase.x < 45
    || leftBase.y - leftTop.y < 12 || rightBase.y - rightTop.y < 12) return undefined;
  const points = [leftBase, leftTop, rightTop, rightBase] as const;
  return points.every(({ x, y }) => x >= 0 && x < width && y >= 0 && y < height) ? points : undefined;
}

function stripe(
  image: Uint8Array, width: number, height: number, first: Point, second: Point, brightOnly = false,
) {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const length = Math.hypot(dx, dy);
  const nx = dy / length;
  const ny = -dx / length;
  const tolerance = brightOnly ? 2 : 1;
  const valueAt = (x: number, y: number) => image[Math.round(y) * width + Math.round(x)];

  return (fraction: number) => {
    const x = first.x + dx * fraction;
    const y = first.y + dy * fraction;
    if (x < 6 || y < 6 || x >= width - 6 || y >= height - 6) return 0;
    let contrast = 0;
    for (let offset = -tolerance; offset <= tolerance; offset++) {
      const px = x + offset * nx;
      const py = y + offset * ny;
      const center = valueAt(px, py);
      const left = valueAt(px - 3.5 * nx, py - 3.5 * ny);
      const right = valueAt(px + 3.5 * nx, py + 3.5 * ny);
      contrast = Math.max(contrast, center - Math.max(left, right));
      if (!brightOnly) contrast = Math.max(contrast, Math.min(left, right) - center);
    }
    return Math.min(1, Math.max(0, (contrast - 6) / 24));
  };
}

function averageSupport(probe: (fraction: number) => number, start: number, end: number, count: number) {
  let sum = 0;
  for (let i = 0; i < count; i++) sum += probe(start + (end - start) * (i + 0.5) / count);
  return sum / count;
}

function postSupport(image: Uint8Array, width: number, height: number, base: Point, top: Point, nearCorner: Point) {
  const pole = stripe(image, width, height, base, top);
  const lower = averageSupport(pole, 0.04, 0.27, 6);
  const middle = averageSupport(pole, 0.27, 0.53, 6);
  const upper = averageSupport(pole, 0.53, 0.94, 8);
  if (lower < 0.38 || middle < 0.38 || upper < 0.35) return null;
  const below = averageSupport(pole, -0.22, -0.04, 5);
  const end = Math.max(0, lower - below);
  // A floor sideline can visually continue the pole in a rear-corner view.
  if (end < 0.22) {
    const poleX = top.x - base.x;
    const poleY = top.y - base.y;
    const floorX = nearCorner.x - base.x;
    const floorY = nearCorner.y - base.y;
    const sine = Math.abs(poleX * floorY - poleY * floorX) / (Math.hypot(poleX, poleY) * Math.hypot(floorX, floorY));
    if (sine > 0.17) return null;
  }
  return { score: (lower + middle + upper + end) / 4, end };
}

/** Find the posts along the doubles sidelines, with continuous tape between their tops. */
export function findCourtNet(transform: Matrix3, image: Uint8Array, width: number, height: number) {
  const topAt = projectPostTop(transform, width, height);
  const leftCorner = projectPoint(transform, { x: 0, y: 0 });
  const rightCorner = projectPoint(transform, { x: doublesCourt.widthM, y: 0 });
  if (!leftCorner || !rightCorner) return undefined;
  const candidates: NetCandidate[] = [];

  // The floor fit already locates the court. Search close to its predicted net and
  // allow for uncertainty in focal length when projecting the elevated tape.
  for (let step = -14; step <= 14; step++) {
    const y = courtMidpointY + step * 0.05;
    const left = { x: 0, y };
    const right = { x: doublesCourt.widthM, y };
    const leftBase = projectPoint(transform, left);
    const rightBase = projectPoint(transform, right);
    if (!leftBase || !rightBase || rightBase.x - leftBase.x < 45) continue;
    let bestAtY: NetCandidate | undefined;
    for (let scaleStep = -5; scaleStep <= 7; scaleStep++) {
      const postHeight = postHeightM * (1 + scaleStep * 0.05);
      const leftTop = topAt(left, postHeight);
      const rightTop = topAt(right, postHeight);
      if (!leftTop || !rightTop || leftBase.y - leftTop.y < 12 || rightBase.y - rightTop.y < 12) continue;
      const tape = stripe(image, width, height, leftTop, rightTop, true);
      const tapeSupport = Math.min(averageSupport(tape, 0.04, 0.5, 14), averageSupport(tape, 0.5, 0.96, 14));
      if (tapeSupport < 0.45) continue;

      const leftSupport = postSupport(image, width, height, leftBase, leftTop, leftCorner);
      const rightSupport = postSupport(image, width, height, rightBase, rightTop, rightCorner);
      if (!leftSupport || !rightSupport || Math.max(leftSupport.end, rightSupport.end) < 0.35) continue;
      const score = tapeSupport + leftSupport.score + rightSupport.score;
      if (!bestAtY || score > bestAtY.score) {
        bestAtY = { y, points: [leftBase, leftTop, rightTop, rightBase], score };
      }
    }
    if (bestAtY) candidates.push(bestAtY);
  }
  candidates.sort((a, b) => b.score - a.score || Math.abs(a.y - courtMidpointY) - Math.abs(b.y - courtMidpointY));
  const [best] = candidates;
  if (!best) return undefined;
  const alternative = candidates.find(({ y }) => Math.abs(y - best.y) > 0.25);
  if (alternative && best.score - alternative.score < 0.12) return undefined;
  return { y: best.y, points: best.points };
}
