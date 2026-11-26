import type {
  Calibration,
  CalibrationInput,
  FramingCheck,
  Matrix3,
  Outcome,
  Pair,
  Point,
  Quad,
  QualityIssue,
} from './contracts';

const PIVOT_EPSILON = 1e-10;
const GEOMETRY_EPSILON = 1e-10;
const MAX_LENGTH_ERROR = 0.02;
const MAX_LANDMARK_SHIFT_PX = 2;

function geometryIssue(code: string, message: string, frameId?: string): QualityIssue {
  return { code, stage: 'geometry', severity: 'blocking', message, ...(frameId ? { frameId } : {}) };
}

function finitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function distance(first: Point, second: Point): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function mapQuad<T, U>(quad: Quad<T>, map: (value: T, index: number) => U): Quad<U> {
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

function sameFiniteSide(matrix: Matrix3, region: Quad<Point>): boolean {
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

function lengthCheck(matrix: Matrix3, check: CalibrationInput['checkLength']): number | null {
  const [first, second] = check.endpointsPx.map((point) => projectPoint(matrix, point));
  if (!first || !second) return null;
  const observed = distance(first, second);
  const low = check.lengthM - check.toleranceM;
  const high = check.lengthM + check.toleranceM;
  const worst = Math.max(Math.abs(observed / low - 1), Math.abs(observed / high - 1));
  return worst <= MAX_LENGTH_ERROR + Number.EPSILON * 4 ? Math.abs(observed / check.lengthM - 1) : null;
}

function distinctLandmarks(points: readonly Point[]): boolean {
  return points.length >= 2 && points.every(finitePoint) &&
    points.some((point) => distance(points[0], point) > 0);
}

function validCheckLength(check: CalibrationInput['checkLength'], corners: Quad<Point>): boolean {
  return Number.isFinite(check.lengthM) && check.lengthM > 0 &&
    Number.isFinite(check.toleranceM) && check.toleranceM >= 0 &&
    check.toleranceM < check.lengthM &&
    check.endpointsPx.every((point) => containsPoint(corners, point)) &&
    distance(...check.endpointsPx) > 0 &&
    !check.endpointsPx.some((point) => corners.some((corner) => distance(point, corner) === 0));
}

export function calibrate(input: CalibrationInput): Outcome<Calibration> {
  const { cornersPx, cornersM, checkLength, landmarksPx, targetFrameId } = input;
  const homography = fitHomography(cornersPx, cornersM);
  if (!homography) {
    return { ok: false, issue: geometryIssue('invalid-calibration-corners',
      'Mark four distinct corners in perimeter order and check the target dimensions.', targetFrameId) };
  }
  if (!validCheckLength(checkLength, cornersPx)) {
    return { ok: false, issue: geometryIssue('invalid-check-length',
      'Mark two separate check points within the target and enter their measured length and tolerance.', targetFrameId) };
  }
  const relativeResidual = lengthCheck(homography, checkLength);
  if (relativeResidual === null) {
    return { ok: false, issue: geometryIssue('check-length-mismatch',
      'Re-mark or remeasure the target and check length. The independent length must agree within 2%, including its tolerance.',
      targetFrameId) };
  }
  if (!distinctLandmarks(landmarksPx)) {
    return { ok: false, issue: geometryIssue('invalid-landmarks',
      'Mark at least two distinct fixed landmarks near the target.', targetFrameId) };
  }
  const scaleTolerance = input.relativeScaleTolerance;
  if (!input.cornerRadiusPx.every((radius) => Number.isFinite(radius) && radius >= 0) ||
      !finitePoint(scaleTolerance) || scaleTolerance.x < 0 || scaleTolerance.x >= 1 ||
      scaleTolerance.y < 0 || scaleTolerance.y >= 1) {
    return { ok: false, issue: geometryIssue('invalid-calibration-uncertainty',
      'Enter finite nonnegative corner radii and scale tolerances less than 100%.', targetFrameId) };
  }
  return { ok: true, value: { input, homography, relativeResidual } };
}

export function checkFraming(calibration: Calibration, framing: FramingCheck): QualityIssue | null {
  const { framingId, landmarksPx } = calibration.input;
  if (framingId !== framing.framingId) {
    return geometryIssue('framing-mismatch', 'Match the camera setup and frame geometry or recalibrate.');
  }
  for (const observations of [framing.nearShotPx, framing.endPx]) {
    if (observations.length !== landmarksPx.length || !distinctLandmarks(observations)) {
      return geometryIssue('missing-landmark-check', 'Recheck the same landmarks near the shot and at the end of the clip.');
    }
    if (observations.some((point, i) => distance(landmarksPx[i], point) > MAX_LANDMARK_SHIFT_PX)) {
      return geometryIssue('landmarks-moved', 'A fixed landmark moved more than 2 source pixels. Verify framing or recalibrate.');
    }
  }
  return null;
}

function cornerScenarios(corners: Quad<Point>, radii: Quad<number>): readonly Quad<Point>[] {
  const signs = [-1, 1] as const;
  const directions = [
    { x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 },
    { x: -1, y: -1 }, { x: -1, y: 1 }, { x: 1, y: -1 }, { x: 1, y: 1 },
  ];
  const scenarios = new Map<string, Quad<Point>>();
  const add = (quad: Quad<Point>) => scenarios.set(JSON.stringify(quad), quad);
  const shifted = (point: Point, direction: Point, i: number): Point => ({
    x: point.x + direction.x * radii[i],
    y: point.y + direction.y * radii[i],
  });
  add(corners);
  for (const direction of directions) {
    add(mapQuad(corners, (corner, i) => shifted(corner, direction, i)));
    if (direction.x && direction.y) {
      corners.forEach((_, selected) => {
        add(mapQuad(corners, (corner, i) => i === selected ? shifted(corner, direction, i) : corner));
      });
    }
  }
  // Shift each pair of opposite edges toward or away from each other. Use the
  // edge's normal in source pixels, including when the target image is rotated.
  for (const edge of [0, 1]) {
    const end = corners[edge + 1];
    const start = corners[edge];
    const x = start.y - end.y;
    const y = end.x - start.x;
    const scale = Math.max(Math.abs(x), Math.abs(y));
    for (const sign of signs) {
      add(mapQuad(corners, (corner, i) => {
        const side = i === edge || i === edge + 1 ? sign : -sign;
        return shifted(corner, { x: side * x / scale, y: side * y / scale }, i);
      }));
    }
  }
  return [...scenarios.values()];
}

export function calibrationScenarios(calibration: Calibration): Outcome<readonly Matrix3[]> {
  const { cornersPx, cornersM, cornerRadiusPx, relativeScaleTolerance, checkLength, targetFrameId } = calibration.input;
  const factors = (tolerance: number) => tolerance ? [1, 1 - tolerance, 1 + tolerance] : [1];
  const base = cornersM[0];
  const matrices: Matrix3[] = [];
  for (const pixels of cornerScenarios(cornersPx, cornerRadiusPx)) {
    for (const x of factors(relativeScaleTolerance.x)) {
      for (const y of factors(relativeScaleTolerance.y)) {
        const metres = mapQuad(cornersM, (point) => ({
          x: base.x + x * (point.x - base.x),
          y: base.y + y * (point.y - base.y),
        }));
        const matrix = fitHomography(pixels, metres);
        if (!matrix || !sameFiniteSide(matrix, cornersPx) || lengthCheck(matrix, checkLength) === null) {
          return { ok: false, issue: geometryIssue('calibration-sensitivity-failed',
            'Recheck target marks and measured tolerances. A plausible calibration fails the geometry or length check.',
            targetFrameId) };
        }
        matrices.push(matrix);
      }
    }
  }
  return { ok: true, value: matrices };
}

export interface SourceGeometry {
  readonly codedWidth: number;
  readonly codedHeight: number;
  /** Clean aperture in coded pixel-edge coordinates. */
  readonly aperture?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly sampleAspectRatio?: Pair<number>;
  /** Clockwise quarter-turn followed by a display-horizontal mirror. */
  readonly rotation: 0 | 90 | 180 | 270;
  readonly mirror: boolean;
}

export interface OrientedGeometry {
  readonly width: number;
  readonly height: number;
  readonly toOriented: Matrix3;
  readonly toCoded: Matrix3;
}

export function orientSourceGeometry(input: SourceGeometry): Outcome<OrientedGeometry> {
  const { codedWidth, codedHeight, rotation, mirror } = input;
  const aperture = input.aperture ?? { x: 0, y: 0, width: codedWidth, height: codedHeight };
  const [numerator, denominator] = input.sampleAspectRatio ?? [1, 1];
  if (![codedWidth, codedHeight, numerator, denominator].every((value) => Number.isSafeInteger(value) && value > 0) ||
      ![aperture.x, aperture.y, aperture.width, aperture.height].every(Number.isFinite) ||
      aperture.x < 0 || aperture.y < 0 || aperture.width <= 0 || aperture.height <= 0 ||
      aperture.x + aperture.width > codedWidth || aperture.y + aperture.height > codedHeight ||
      ![0, 90, 180, 270].includes(rotation)) {
    return { ok: false, issue: geometryIssue('unsupported-source-geometry',
      'The source crop, aspect ratio, or orientation is invalid. Check the original file and manifest.') };
  }
  const ratio = numerator / denominator;
  const displayWidth = aperture.width * ratio;
  const displayHeight = aperture.height;
  const cropAndScale: Matrix3 = [ratio, 0, -aperture.x * ratio, 0, 1, -aperture.y, 0, 0, 1];
  const rotations: Record<SourceGeometry['rotation'], Matrix3> = {
    0: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    90: [0, -1, displayHeight, 1, 0, 0, 0, 0, 1],
    180: [-1, 0, displayWidth, 0, -1, displayHeight, 0, 0, 1],
    270: [0, 1, 0, -1, 0, displayWidth, 0, 0, 1],
  };
  const swapped = rotation === 90 || rotation === 270;
  const width = swapped ? displayHeight : displayWidth;
  const height = swapped ? displayWidth : displayHeight;
  const oriented = multiplyMatrix3(rotations[rotation], cropAndScale);
  const toOriented = mirror ? multiplyMatrix3([-1, 0, width, 0, 1, 0, 0, 0, 1], oriented) : oriented;
  const toCoded = invertMatrix3(toOriented);
  if (!toCoded) {
    return { ok: false, issue: geometryIssue('unsupported-source-geometry',
      'The source orientation does not have a valid inverse. Check the original file and manifest.') };
  }
  return { ok: true, value: { width, height, toOriented, toCoded } };
}
