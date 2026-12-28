import type { DetectedCourt, Point } from './ports.js';

// Doubles floor. Origin at near left. X runs across, Y away from the near baseline, Z up.
export const widthM = 6.10;
export const lengthM = 13.40;
export const netYM = lengthM / 2;

export type Vector = readonly [number, number, number];
export const dot = (a: Vector, b: Vector) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
export const scale = (a: Vector, k: number): Vector => [a[0]*k, a[1]*k, a[2]*k];
export const plus = (a: Vector, b: Vector): Vector => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const unit = (a: Vector) => scale(a, 1 / Math.hypot(...a));
const cross = (a: Vector, b: Vector): Vector =>
  [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];

export interface FlightCamera {
  readonly centerPx: Point;
  readonly focalPx: number;
  readonly originM: Vector;
  readonly axes: readonly [Vector, Vector, Vector];
  readonly residualPx: number;
  readonly netChecked: boolean;
}

export function project(camera: FlightCamera, location: Vector): Point | null {
  const relative = plus(location, scale(camera.originM, -1));
  const [u, v, w] = camera.axes;
  const depth = dot(w, relative);
  if (!(depth > .5)) return null;
  return {
    x: camera.centerPx.x + camera.focalPx * dot(u, relative) / depth,
    y: camera.centerPx.y + camera.focalPx * dot(v, relative) / depth,
  };
}

export function ray(camera: FlightCamera, pixel: Point): Vector {
  const [u, v, w] = camera.axes;
  return plus(w, plus(scale(u, (pixel.x - camera.centerPx.x) / camera.focalPx),
    scale(v, (pixel.y - camera.centerPx.y) / camera.focalPx)));
}

/**
 * Decompose the floor homography with a square-pixel, centered, undistorted pinhole prior.
 * The two world columns are orthogonal with equal lengths after dividing by focal length.
 * A frontal/affine view has no focal constraint, so never fall back to a nominal phone lens.
 */
export function calibrateFlightCamera(court: DetectedCourt, width: number, height: number, tolerancePx: number): FlightCamera | null {
  const centerPx = { x: width / 2, y: height / 2 };
  const [a, b, c, d] = court.corners.map(p => ({ x: p.x - centerPx.x, y: p.y - centerPx.y }));
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const determinant = (b.x-c.x)*(d.y-c.y) - (d.x-c.x)*(b.y-c.y);
  if (Math.abs(determinant) < width * height * 0.0005) return null;
  const g = (dx * (d.y-c.y) - dy * (d.x-c.x)) / determinant;
  const h = (dy * (b.x-c.x) - dx * (b.y-c.y)) / determinant;
  if (Math.min(1 + g, 1 + h, 1 + g + h) <= 0) return null;
  const column = (p: Point, w: number, metres: number): Vector =>
    scale([p.x * (1+w) - a.x, p.y * (1+w) - a.y, w], 1 / metres);
  const x = column(b, g, widthM), y = column(d, h, lengthM);
  // Least squares over the two homogeneous constraints in f².
  const norm = (v: Vector) => v[0]**2 + v[1]**2;
  const k = x[2]**2 - y[2]**2, l = 2*x[2]*y[2];
  const focalPx = Math.sqrt((k * (norm(y) - norm(x)) - 2*l * (x[0]*y[0] + x[1]*y[1])) / (k*k + l*l));
  const size = Math.max(width, height);
  if (!(focalPx >= .2*size && focalPx <= 5*size) || Math.hypot(g, h) < .02) return null;
  const unproject = ([u,v,w]: Vector): Vector => [u/focalPx, v/focalPx, w];
  const ex = unit(unproject(x)), ez = unit(cross(ex, unproject(y))), ey = cross(ez, ex);
  const depth = 2 / (Math.hypot(...unproject(x)) + Math.hypot(...unproject(y)));
  const translation = scale(unproject([a.x, a.y, 1]), -depth);
  const originM: Vector = [dot(ex, translation), dot(ey, translation), dot(ez, translation)];
  if (!(originM[2] > .2 && originM[2] < 30)) return null;
  const camera: FlightCamera = {
    focalPx, centerPx, originM, netChecked: !!court.net, residualPx: 0,
    axes: [[ex[0], ey[0], ez[0]], [ex[1], ey[1], ez[1]], [ex[2], ey[2], ez[2]]],
  };
  const targets: Vector[] = [[0,0,0], [widthM,0,0], [widthM,lengthM,0], [0,lengthM,0]];
  if (court.net) targets.push([0,netYM,0], [0,netYM,1.55], [widthM,netYM,1.55], [widthM,netYM,0]);
  const observed = [...court.corners, ...court.net ?? []];
  const residualPx = Math.max(...targets.map((p, index) => {
    const projected = project(camera, p);
    return projected ? Math.hypot(projected.x - observed[index].x, projected.y - observed[index].y) : Infinity;
  }));
  return residualPx <= tolerancePx ? { ...camera, residualPx } : null;
}
