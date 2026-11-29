import { describe, expect, it } from 'vitest';
import { containsPoint, fitHomography, invertMatrix3, multiplyMatrix3, projectPoint } from '../../src/geometry/projective';
import type { CalibrationInput, Outcome, Pair, Point, Quad } from '../../src/measurement/contracts';
import { calibrate, calibrationScenarios, checkFraming, projectCorkMarks } from '../../src/measurement/geometry';
import { orientSourceGeometry } from '../../src/media/source-geometry';
import fixture from '../fixtures/geometry-v1.json';

const quad = (values: readonly Point[]): Quad<Point> => [values[0], values[1], values[2], values[3]];
const pair = (values: readonly Point[]): Pair<Point> => [values[0], values[1]];
const base: CalibrationInput = {
  id: 'target',
  revision: 0,
  sourceSha256: '3'.repeat(64),
  targetFrameId: 'target-frame',
  framingId: 'fixed-setup',
  cornersM: quad(fixture.planeCornersM),
  cornersPx: quad(fixture.affineCornersPx),
  cornerRadiusPx: [0, 0, 0, 0],
  relativeScaleTolerance: { x: 0, y: 0 },
  checkLength: { endpointsPx: pair(fixture.affineCheckPx), lengthM: fixture.checkLengthM, toleranceM: 0 },
  landmarksPx: [{ x: 40, y: 190 }, { x: 580, y: 430 }],
};

function success<T>(result: Outcome<T>): T {
  if (!result.ok) throw new Error(result.issue.message);
  return result.value;
}

function expectPoint(point: Point | null, expected: Point) {
  expect(point).not.toBeNull();
  expect(Math.abs(point!.x - expected.x)).toBeLessThan(fixture.absoluteMetreTolerance);
  expect(Math.abs(point!.y - expected.y)).toBeLessThan(fixture.absoluteMetreTolerance);
}

describe('flight-plane geometry', () => {
  it('projects a cork mark and rejects uncertainty outside the calibrated region', () => {
    const calibration = success(calibrate(base));
    const mark = { frameId: 'cork', pointPx: fixture.affineTestPointPx, radiusPx: 1, status: 'usable' } as const;
    const projected = success(projectCorkMarks(new Map([[mark.frameId, mark]]), calibration, calibration.homography));
    expect(projected.get(mark.frameId)?.x).toBeCloseTo(fixture.testPointM.x);
    expect(projected.get(mark.frameId)?.y).toBeCloseTo(fixture.testPointM.y);
    expect(projected.get(mark.frameId)?.radiusM).toBeCloseTo(Math.SQRT2 * 0.01);
    const edgeMark = { ...mark, pointPx: base.cornersPx[0] };
    expect(projectCorkMarks(new Map([[mark.frameId, edgeMark]]), calibration, calibration.homography))
      .toMatchObject({ ok: false, issue: { code: 'mark-uncertainty-outside-calibration', frameId: mark.frameId } });
  });

  it('maps an independent interior point through a non-affine projection', () => {
    expect(fixture.schemaVersion).toBe(1);
    const calibration = success(calibrate({
      ...base,
      cornersPx: quad(fixture.projectiveCornersPx),
      checkLength: { ...base.checkLength, endpointsPx: pair(fixture.projectiveCheckPx) },
    }));
    expect(calibration.relativeResidual).toBeCloseTo(0, 10);
    expectPoint(projectPoint(calibration.homography, fixture.projectiveTestPointPx), fixture.testPointM);
    const inverse = invertMatrix3(calibration.homography);
    if (!inverse) throw new Error('Expected an invertible plane');
    expectPoint(projectPoint(inverse, fixture.testPointM), fixture.projectiveTestPointPx);
    const identity = multiplyMatrix3(inverse, calibration.homography);
    expectPoint(projectPoint(identity, fixture.projectiveTestPointPx), fixture.projectiveTestPointPx);
  });

  it('includes the boundary and rejects outside points', () => {
    expect(containsPoint(base.cornersPx, { x: 100, y: 300 })).toBe(true);
    expect(containsPoint(base.cornersPx, { x: 99.9, y: 300 })).toBe(false);
    expect(containsPoint(base.cornersPx, { x: 180, y: Number.NaN })).toBe(false);
  });

  it('rejects crossed, duplicate, collinear and near-singular target corners', () => {
    const [a, b, c, d] = base.cornersPx;
    const badQuads: Quad<Point>[] = [
      [a, b, d, c],
      [a, b, b, d],
      [a, b, { x: 500, y: 400 }, { x: 600, y: 400 }],
      [a, b, { x: 500, y: 399.999999999 }, { x: 100, y: 399.999999999 }],
    ];
    for (const cornersPx of badQuads) {
      expect(calibrate({ ...base, cornersPx })).toMatchObject({
        ok: false, issue: { code: 'invalid-calibration-corners' },
      });
    }
    expect(fitHomography(base.cornersPx, base.cornersM)).not.toBeNull();
    expect(invertMatrix3([1, 0, 0, 1, 0, 0, 0, 0, 1])).toBeNull();
    expect(projectPoint([1, 0, 0, 0, 1, 0, 1, 0, -50], { x: 50, y: 60 })).toBeNull();
  });

  it('blocks a 4.4 m entry for an independently checked 4.0 m target width', () => {
    expect(calibrate({
      ...base,
      cornersM: [{ x: 0, y: 0 }, { x: 4.4, y: 0 }, { x: 4.4, y: 2 }, { x: 0, y: 2 }],
    })).toMatchObject({ ok: false, issue: { code: 'check-length-mismatch' } });
    expect(calibrate({
      ...base,
      checkLength: { ...base.checkLength, toleranceM: 0.05 },
    })).toMatchObject({ ok: false, issue: { code: 'check-length-mismatch' } });
    expect(calibrate({
      ...base,
      checkLength: { ...base.checkLength, lengthM: 0 },
    })).toMatchObject({ ok: false, issue: { code: 'invalid-check-length' } });
    expect(calibrate({
      ...base,
      checkLength: { ...base.checkLength, endpointsPx: [base.cornersPx[0], base.cornersPx[1]], lengthM: 4 },
    })).toMatchObject({ ok: false, issue: { code: 'invalid-check-length' } });
  });

  it('verifies the setup and rechecks landmarks near the strike and at the end', () => {
    const calibration = success(calibrate(base));
    const framing = { framingId: base.framingId, nearShotPx: base.landmarksPx, endPx: base.landmarksPx };
    expect(checkFraming(calibration, framing)).toBeNull();
    expect(checkFraming(calibration, { ...framing, nearShotPx: [{ x: 42, y: 190 }, base.landmarksPx[1]] })).toBeNull();
    expect(checkFraming(calibration, { ...framing, nearShotPx: [{ x: 42.01, y: 190 }, base.landmarksPx[1]] }))
      .toMatchObject({ code: 'landmarks-moved' });
    expect(checkFraming(calibration, { ...framing, endPx: [{ x: 40, y: 190 }, { x: 580, y: 433 }] }))
      .toMatchObject({ code: 'landmarks-moved' });
    expect(checkFraming(calibration, { ...framing, endPx: [] })).toMatchObject({ code: 'missing-landmark-check' });
    expect(checkFraming(calibration, { ...framing, framingId: 'changed' })).toMatchObject({ code: 'framing-mismatch' });
  });

  it('enumerates repeatable corner and scale variants and blocks a failed plausible refit', () => {
    const nominal = success(calibrate(base));
    expect(success(calibrationScenarios(nominal))).toEqual([nominal.homography]);
    const uncertain = success(calibrate({
      ...base, cornerRadiusPx: [1, 1, 1, 1], relativeScaleTolerance: { x: 0.005, y: 0.005 },
    }));
    const scenarios = success(calibrationScenarios(uncertain));
    expect(scenarios.length).toBeGreaterThan(75);
    expect(scenarios).toEqual(success(calibrationScenarios(uncertain)));
    const interim = fixture.affineTestPointPx;
    const projected = scenarios.map((scenario) => projectPoint(scenario, interim)!.x);
    expect(Math.min(...projected)).toBeLessThan(fixture.testPointM.x);
    expect(Math.max(...projected)).toBeGreaterThan(fixture.testPointM.x);
    const excessive = success(calibrate({ ...base, cornerRadiusPx: [30, 30, 30, 30] }));
    expect(calibrationScenarios(excessive)).toMatchObject({
      ok: false, issue: { code: 'calibration-sensitivity-failed' },
    });
  });
});

describe('source orientation', () => {
  const source = {
    codedWidth: 640,
    codedHeight: 480,
    aperture: { x: 40, y: 30, width: 400, height: 320 },
    sampleAspectRatio: [3, 2] as const,
  };

  it('undoes crop, sample aspect ratio, quarter turns and display-horizontal mirroring', () => {
    const sample = { x: 62, y: 71 };
    const cases = [
      [0, 600, 320, { x: 33, y: 41 }],
      [90, 320, 600, { x: 279, y: 33 }],
      [180, 600, 320, { x: 567, y: 279 }],
      [270, 320, 600, { x: 41, y: 567 }],
    ] as const;
    for (const [rotation, width, height, point] of cases) {
      for (const mirror of [false, true]) {
        const geometry = success(orientSourceGeometry({ ...source, rotation, mirror }));
        const expected = { x: mirror ? width - point.x : point.x, y: point.y };
        expect(geometry).toMatchObject({ width, height });
        expectPoint(projectPoint(geometry.toOriented, sample), expected);
        expectPoint(projectPoint(geometry.toCoded, expected), sample);
      }
    }
  });

  it('preserves the calibrated plane when marking in cropped and rotated coordinates', () => {
    const geometry = success(orientSourceGeometry({
      ...source, aperture: { x: 40, y: 30, width: 550, height: 430 }, rotation: 90, mirror: true,
    }));
    const orient = (point: Point) => projectPoint(geometry.toOriented, point)!;
    const calibrated = success(calibrate({
      ...base,
      cornersPx: quad(base.cornersPx.map(orient)),
      landmarksPx: base.landmarksPx.map(orient),
      checkLength: { ...base.checkLength, endpointsPx: pair(base.checkLength.endpointsPx.map(orient)) },
    }));
    expectPoint(projectPoint(calibrated.homography, orient(fixture.affineTestPointPx)), fixture.testPointM);
  });

  it('rejects unsupported orientation inputs before returning transforms', () => {
    const geometry = { ...source, rotation: 0, mirror: false } as const;
    expect(orientSourceGeometry({ ...geometry, aperture: { ...source.aperture, width: 601 } })).toMatchObject({
      ok: false, issue: { code: 'unsupported-source-geometry' },
    });
    expect(orientSourceGeometry({ ...geometry, sampleAspectRatio: [0, 1] })).toMatchObject({
      ok: false, issue: { code: 'unsupported-source-geometry' },
    });
  });
});
