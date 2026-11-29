export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Quad<T> = readonly [T, T, T, T];
export type Matrix3 = readonly [number, number, number, number, number, number, number, number, number];

const PIVOT_EPSILON = 1e-10;
const GEOMETRY_EPSILON = 1e-10;

export function finitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function distance(first: Point, second: Point): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function mapQuad<T, U>(quad: Quad<T>, map: (value: T, index: number) => U): Quad<U> {
  return [map(quad[0], 0), map(quad[1], 1), map(quad[2], 2), map(quad[3], 3)];
}

function cross(first: Point, second: Point, point: Point): number {
  return (second.x - first.x) * (point.y - first.y) - (second.y - first.y) * (point.x - first.x);
}

function edgeScale(quad: Quad<Point>): number {
  return Math.max(...quad.map((point, i) => distance(point, quad[(i + 1) % 4])));
}

function winding(quad: Quad<Point>): number {
  if (!quad.every(finitePoint)) return 0;
  const scale = edgeScale(quad);
  if (!(scale > 0) || !Number.isFinite(scale)) return 0;
  const areaTolerance = GEOMETRY_EPSILON * scale * scale;
  const turns = quad.map((point, i) => cross(point, quad[(i + 1) % 4], quad[(i + 2) % 4]));
  if (turns.every((turn) => turn > areaTolerance)) return 1;
  if (turns.every((turn) => turn < -areaTolerance)) return -1;
  return 0;
}

export function containsPoint(corners: Quad<Point>, point: Point): boolean {
  const direction = winding(corners);
  if (!direction || !finitePoint(point)) return false;
  const scale = edgeScale(corners);
  const limit = GEOMETRY_EPSILON * scale * scale;
  return corners.every((corner, i) => direction * cross(corner, corners[(i + 1) % 4], point) >= -limit);
}

export function multiplyMatrix3(left: Matrix3, right: Matrix3): Matrix3 {
  return [
    left[0] * right[0] + left[1] * right[3] + left[2] * right[6],
    left[0] * right[1] + left[1] * right[4] + left[2] * right[7],
    left[0] * right[2] + left[1] * right[5] + left[2] * right[8],
    left[3] * right[0] + left[4] * right[3] + left[5] * right[6],
    left[3] * right[1] + left[4] * right[4] + left[5] * right[7],
    left[3] * right[2] + left[4] * right[5] + left[5] * right[8],
    left[6] * right[0] + left[7] * right[3] + left[8] * right[6],
    left[6] * right[1] + left[7] * right[4] + left[8] * right[7],
    left[6] * right[2] + left[7] * right[5] + left[8] * right[8],
  ];
}

function denominator(matrix: Matrix3, point: Point): number | null {
  const x = matrix[6] * point.x;
  const y = matrix[7] * point.y;
  const w = x + y + matrix[8];
  const scale = Math.abs(x) + Math.abs(y) + Math.abs(matrix[8]);
  return Math.abs(w) > GEOMETRY_EPSILON * scale ? w : null;
}

export function projectPoint(matrix: Matrix3, point: Point): Point | null {
  const w = denominator(matrix, point);
  if (w === null) return null;
  const mapped = {
    x: (matrix[0] * point.x + matrix[1] * point.y + matrix[2]) / w,
    y: (matrix[3] * point.x + matrix[4] * point.y + matrix[5]) / w,
  };
  return finitePoint(mapped) ? mapped : null;
}

export function sameFiniteSide(matrix: Matrix3, region: Quad<Point>): boolean {
  const sides = region.map((point) => denominator(matrix, point));
  const first = sides[0];
  return first !== null && sides.every((side) => side !== null && Math.sign(side) === Math.sign(first));
}

function normalize(quad: Quad<Point>) {
  const centre = {
    x: quad.reduce((sum, point) => sum + point.x / 4, 0),
    y: quad.reduce((sum, point) => sum + point.y / 4, 0),
  };
  const meanDistance = quad.reduce((sum, point) => sum + distance(centre, point) / 4, 0);
  const scale = Math.SQRT2 / meanDistance;
  const transform: Matrix3 = [scale, 0, -scale * centre.x, 0, scale, -scale * centre.y, 0, 0, 1];
  const inverse: Matrix3 = [1 / scale, 0, centre.x, 0, 1 / scale, centre.y, 0, 0, 1];
  const points = mapQuad(quad, (point) => ({
    x: (point.x - centre.x) * scale,
    y: (point.y - centre.y) * scale,
  }));
  return { transform, inverse, points };
}

function solveSystem(rows: number[][]): number[] | null {
  const size = rows.length;
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let i = column + 1; i < size; i++) {
      if (Math.abs(rows[i][column]) > Math.abs(rows[pivot][column])) pivot = i;
    }
    const magnitude = rows[pivot][column];
    if (!Number.isFinite(magnitude) || Math.abs(magnitude) < PIVOT_EPSILON) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let j = column; j <= size; j++) rows[column][j] /= magnitude;
    for (let i = column + 1; i < size; i++) {
      const multiple = rows[i][column];
      for (let j = column; j <= size; j++) rows[i][j] -= multiple * rows[column][j];
    }
  }
  const solution = new Array<number>(size);
  for (let i = size - 1; i >= 0; i--) {
    let value = rows[i][size];
    for (let j = i + 1; j < size; j++) value -= rows[i][j] * solution[j];
    solution[i] = value;
  }
  return solution.every(Number.isFinite) ? solution : null;
}

function determinant([a, b, c, d, e, f, g, h, i]: Matrix3): number {
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

export function invertMatrix3([a, b, c, d, e, f, g, h, i]: Matrix3): Matrix3 | null {
  const first = e * i - f * h;
  const second = f * g - d * i;
  const third = d * h - e * g;
  const det = a * first + b * second + c * third;
  const scale = Math.abs(a * first) + Math.abs(b * second) + Math.abs(c * third);
  if (!Number.isFinite(det) || Math.abs(det) <= PIVOT_EPSILON * scale) return null;
  const inverse: Matrix3 = [
    first / det, (c * h - b * i) / det, (b * f - c * e) / det,
    second / det, (a * i - c * g) / det, (c * d - a * f) / det,
    third / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
  return inverse.every(Number.isFinite) ? inverse : null;
}

export function fitHomography(from: Quad<Point>, to: Quad<Point>): Matrix3 | null {
  if (!winding(from) || !winding(to)) return null;
  const source = normalize(from);
  const destination = normalize(to);
  // The normalized source centroid is inside the convex quad, so a valid
  // mapping has a nonzero denominator there and can set its constant to one.
  const equations = source.points.flatMap(({ x, y }, i) => {
    const { x: u, y: v } = destination.points[i];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  });
  const solution = solveSystem(equations);
  if (!solution) return null;
  const [a, b, c, d, e, f, g, h] = solution;
  const normalized: Matrix3 = [a, b, c, d, e, f, g, h, 1];
  const norm = Math.hypot(...normalized);
  if (Math.abs(determinant(normalized)) <= PIVOT_EPSILON * norm ** 3) return null;
  const matrix = multiplyMatrix3(destination.inverse, multiplyMatrix3(normalized, source.transform));
  return matrix.every(Number.isFinite) && sameFiniteSide(matrix, from) ? matrix : null;
}
