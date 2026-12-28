import { lengthM, netYM, plus, project, ray, scale, widthM, type FlightCamera, type Vector } from './flight-camera.js';
import { advance, gravity, optimize, type State } from './flight-physics.js';
import type { Point } from './ports.js';

export type FlightModel = 'gravity' | 'drag' | 'net-plane' | 'planar';
export interface FlightObservation {
  readonly frameId: string;
  readonly timeUs: number;
  readonly offset: Point;
  /** Pixel in the reference camera after removing this frame's translation. */
  readonly pixel: Point;
}

function plausible([x, y, z]: Vector) {
  return x >= -2 && x <= widthM + 2 && y >= -3 && y <= lengthM + 3 && z >= -.15 && z <= 10;
}

/** Clip a viewing ray to the playable volume. Unknown launch depth is searched within this interval. */
function depths(camera: FlightCamera, direction: Vector) {
  let lo = .6, hi = 60;
  for (const [axis, min, max] of [[0, -2, widthM + 2], [1, -3, lengthM + 3], [2, 0, 9]]) {
    const component = direction[axis], start = camera.originM[axis];
    if (Math.abs(component) < 1e-8) {
      if (start < min || start > max) return [];
      continue;
    }
    const a = (min - start) / component, b = (max - start) / component;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  return lo < hi ? [.08, .28, .5, .72, .92].map(t => lo + (hi - lo) * t) : [];
}

/** State at a supported plane crossing, found between two samples, never extrapolated. */
export function crossing(initial: State, axis: 1 | 2, plane: number, duration: number, drag: number) {
  let lo = 0, hi = duration;
  const before = initial.p[axis] - plane;
  const last = advance(initial, hi, drag);
  if (!last || before * (last.p[axis] - plane) > 0) return null;
  for (let i = 0; i < 17; ++i) {
    const t = (lo + hi) / 2;
    const middle = advance(initial, t, drag);
    if (!middle) return null;
    if (before * (middle.p[axis] - plane) > 0) lo = t;
    else hi = t;
  }
  const state = advance(initial, hi, drag);
  return state && { ...state, seconds: hi };
}

interface Fit {
  initial: State;
  cost: number;
  params: number[];
}

/** Estimate camera depth and velocity from a timed track. No reference observations enter the fit. */
export function fitTrajectory(camera: FlightCamera, samples: readonly FlightObservation[], model: FlightModel, drag: number) {
  const first = samples[0], last = samples.at(-1)!;
  const duration = (last.timeUs - first.timeUs) / 1e6;
  const from = ray(camera, first.pixel), to = ray(camera, last.pixel);
  // Cap the work per optimization. Residual and validity checks below use all original observations.
  const support = samples.length <= 32 ? samples : Array.from({ length: 32 }, (_, i) =>
    samples[Math.round(i * (samples.length - 1) / 31)]);
  const start = (d: number) => plus(camera.originM, scale(from, d));
  function launch(params: number[], k: number): State | null {
    if (model === 'net-plane') {
      const [x, z, vx, vy, vz, t] = params;
      if (t <= 0 || t >= duration || Math.abs(vy) < .1) return null;
      return advance({ p: [x, netYM, z], v: [vx, vy, vz] }, -t, k);
    }
    // A straight lane has no lateral velocity. Its X coordinate follows from the fitted depth.
    const [depth, vx, vy, vz] = params;
    return { p: start(depth), v: model === 'planar' ? [0, vx, vy] : [vx, vy, vz] };
  }
  function evaluate(params: number[], k: number) {
    let state = launch(params, k);
    if (!state || Math.hypot(...state.v) > 165) return null;
    const errors: number[] = [];
    let prior = first.timeUs;
    for (const { timeUs, pixel } of support) {
      state = advance(state, (timeUs - prior) / 1e6, k);
      if (!state) return null;
      const p = project(camera, state.p);
      if (!p) return null;
      errors.push(p.x - pixel.x, p.y - pixel.y);
      prior = timeUs;
    }
    return errors;
  }

  const seeds: { params: number[]; score: number }[] = [];
  for (const d of depths(camera, from)) {
    const p = start(d);
    for (const depth of depths(camera, to)) {
      const end = plus(camera.originM, scale(to, depth));
      const delta = plus(end, scale(p, -1));
      const kd = drag * Math.hypot(...delta);
      // Constant-direction drag gives a first guess for the speed before nonlinear fitting.
      const speedScale = kd > 1e-5 ? Math.expm1(kd) / kd : 1;
      const v = scale(plus(delta, [0, 0, .5 * gravity * duration**2]), speedScale / duration);
      if (Math.hypot(...v) > 160) continue;
      let params = model === 'planar' ? [d, v[1], v[2]] : [d, ...v];
      if (model === 'net-plane') {
        const net = crossing({ p, v }, 1, netYM, duration, drag);
        if (!net || !plausible(net.p)) continue;
        params = [net.p[0], net.p[2], ...net.v, net.seconds];
      }
      const errors = evaluate(params, drag);
      if (errors) seeds.push({ params, score: errors.reduce((sum, e) => sum + Math.abs(e), 0) });
    }
  }

  function solve(params: number[], k: number): Fit | null {
    const candidate = optimize(x => evaluate(x, k), params);
    const initial = candidate && launch(candidate.params, k);
    if (!candidate || !initial || !plausible(initial.p) || Math.hypot(...initial.v) < 1) return null;
    const end = advance(initial, duration, k);
    return end && plausible(end.p) ? { ...candidate, initial } : null;
  }
  const solutions = seeds.sort((a, b) => a.score - b.score).slice(0, 5)
    .map(seed => solve(seed.params, drag)).filter((v): v is Fit => !!v).sort((a, b) => a.cost - b.cost);
  if (!solutions.length) return null;
  const best = solutions[0], speed = Math.hypot(...best.initial.v);
  const close = solutions.filter(fit => fit.cost <= best.cost + 0.02 * support.length);
  if (close.some(fit => Math.abs(Math.hypot(...fit.initial.v) / speed - 1) > .12)) return null;
  // Perturb k and refit. This is a sensitivity diagnostic, never a confidence interval.
  const alternatives = drag ? [.95, 1.05].map(f => solve(best.params, f * drag)) : [];
  const speeds = alternatives.flatMap(fit => fit ? [Math.hypot(...fit.initial.v)] : []);
  return {
    initial: best.initial, convergedStarts: solutions.length,
    dragSensitivityKmh: speeds.length === 2 ? Math.max(...speeds.map(s => Math.abs(s - speed))) * 3.6 : null,
    alternateSpeedsKmh: speeds.map(s => s * 3.6),
  };
}
