import {
  containsPoint, distance, finitePoint, fitHomography, mapQuad, projectPoint, sameFiniteSide,
} from '../geometry/projective';
import type {
  Calibration, CalibrationInput, CorkMark, FlightPositionM, FramingCheck, Matrix3, Outcome, Point, Quad, QualityIssue,
} from './contracts';

const MAX_LENGTH_ERROR = 0.02;
const MAX_LANDMARK_SHIFT_PX = 2;

function geometryIssue(code: string, message: string, frameId?: string): QualityIssue {
  return { code, stage: 'geometry', severity: 'blocking', message, ...(frameId ? { frameId } : {}) };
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

export function projectCorkMarks(
  marks: ReadonlyMap<string, CorkMark>, calibration: Calibration, matrix: Matrix3,
): Outcome<ReadonlyMap<string, FlightPositionM>> {
  const region = calibration.input.cornersPx;
  const denominatorSigns = region.map(({ x, y }) => Math.sign(matrix[6] * x + matrix[7] * y + matrix[8]));
  if (denominatorSigns.some((sign) => !sign || sign !== denominatorSigns[0])) {
    return { ok: false, issue: geometryIssue('calibration-scenario-invalid', 'Resolve the calibration uncertainty across the measured flight area.') };
  }
  const projected = new Map<string, FlightPositionM>();
  for (const [id, mark] of marks) {
    const nominal = projectPoint(matrix, mark.pointPx);
    if (!nominal || !containsPoint(region, mark.pointPx)) {
      return { ok: false, issue: geometryIssue('mark-outside-calibration', 'Keep the measured flight inside the calibrated target area.', id) };
    }
    let radiusM = 0;
    for (const dx of [-mark.radiusPx, mark.radiusPx]) {
      for (const dy of [-mark.radiusPx, mark.radiusPx]) {
        const corner = { x: mark.pointPx.x + dx, y: mark.pointPx.y + dy };
        const bound = projectPoint(matrix, corner);
        if (!bound || !containsPoint(region, corner)) {
          return { ok: false, issue: geometryIssue('mark-uncertainty-outside-calibration', 'Keep the cork and its mark uncertainty inside the calibrated target area.', id) };
        }
        radiusM = Math.max(radiusM, Math.hypot(bound.x - nominal.x, bound.y - nominal.y));
      }
    }
    projected.set(id, { ...nominal, radiusM });
  }
  return { ok: true, value: projected };
}
