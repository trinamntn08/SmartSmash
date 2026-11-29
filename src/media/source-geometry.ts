import { invertMatrix3, multiplyMatrix3 } from '../geometry/projective';
import type { Matrix3, Outcome, Pair } from '../measurement/contracts';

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
    return { ok: false, issue: {
      code: 'unsupported-source-geometry', stage: 'geometry', severity: 'blocking',
      message: 'The source crop, aspect ratio, or orientation is invalid. Check the original file and manifest.',
    } };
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
    return { ok: false, issue: {
      code: 'unsupported-source-geometry', stage: 'geometry', severity: 'blocking',
      message: 'The source orientation does not have a valid inverse. Check the original file and manifest.',
    } };
  }
  return { ok: true, value: { width, height, toOriented, toCoded } };
}
