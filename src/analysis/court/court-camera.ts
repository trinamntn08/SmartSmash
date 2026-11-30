import type { Matrix3 } from '../../geometry/projective';

// The court axes are perpendicular and expressed in the same world units.
// Check rectilinear lenses with the optical centre near the image centre.
export function estimateCourtCamera(transform: Matrix3, aspect: number, width: number, height: number) {
  const ax = transform[0] - width / 2 * transform[6];
  const ay = transform[3] - height / 2 * transform[6];
  const bx = (transform[1] - width / 2 * transform[7]) * aspect;
  const by = (transform[4] - height / 2 * transform[7]) * aspect;
  const az = transform[6];
  const bz = transform[7] * aspect;
  const aa = ax * ax + ay * ay;
  const bb = bx * bx + by * by;
  const ab = ax * bx + ay * by;
  let error = Infinity;
  let focal = 0;
  for (const ratio of [0.39, 0.53, 0.70, 0.94, 1.25, 1.65, 2.15]) {
    const focalSquared = (ratio * width) ** 2;
    const a = aa + az * az * focalSquared;
    const b = bb + bz * bz * focalSquared;
    const orthogonality = (ab + az * bz * focalSquared) / Math.sqrt(a * b);
    const relativeScale = (a - b) / (a + b);
    const fitError = orthogonality ** 2 + relativeScale ** 2;
    if (fitError >= error) continue;
    error = fitError;
    focal = ratio * width;
  }
  return { error, focal };
}
