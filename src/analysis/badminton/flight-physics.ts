import { plus, scale, type Vector } from './flight-camera.js';

export const gravity = 9.81;
export interface State {
  readonly p: Vector;
  readonly v: Vector;
}

// dv/dt = g - k |v| v. Steps are in seconds, velocities in m/s, drag in 1/m.
// Use RK4 in either direction, halting quickly if a reverse integration diverges.
export function advance({ p, v }: State, seconds: number, drag: number): State | null {
  const count = Math.ceil(Math.abs(seconds) * 120);
  if (!Number.isFinite(count) || count > 360) return null;
  if (!count) return { p, v };
  const dt = seconds / count;
  function acceleration(velocity: Vector): Vector {
    return plus([0, 0, -gravity], scale(velocity, -drag * Math.hypot(...velocity)));
  }
  for (let i = 0; i < count; ++i) {
    const a = acceleration(v), v2 = plus(v, scale(a, dt/2));
    const b = acceleration(v2), v3 = plus(v, scale(b, dt/2));
    const c = acceleration(v3), v4 = plus(v, scale(c, dt));
    const d = acceleration(v4);
    p = plus(p, scale(plus(plus(v, v4), scale(plus(v2, v3), 2)), dt/6));
    v = plus(v, scale(plus(plus(a, d), scale(plus(b, c), 2)), dt/6));
    if (!(Math.hypot(...v) <= 165)) return null;
  }
  return { p, v };
}

// Pivoted elimination of a damped normal equation with 3, 4 or 6 unknowns.
function solve(rows: number[][]): number[] | null {
  const n = rows.length;
  for (let i = 0; i < n; ++i) {
    let best = i;
    for (let j = i + 1; j < n; ++j) if (Math.abs(rows[j][i]) > Math.abs(rows[best][i])) best = j;
    [rows[best], rows[i]] = [rows[i], rows[best]];
    if (!(Math.abs(rows[i][i]) > 1e-12)) return null;
    const divisor = rows[i][i];
    for (let k = i; k <= n; ++k) rows[i][k] /= divisor;
    for (let j = 0; j < n; ++j) {
      if (j === i) continue;
      const factor = rows[j][i];
      for (let k = i; k <= n; ++k) rows[j][k] -= rows[i][k] * factor;
    }
  }
  return rows.map(row => row[n]);
}

type Residuals = (parameters: number[]) => number[] | null;
const loss = (errors: number[]) => errors.reduce((sum, e) => sum + Math.sqrt(1 + (e/4)**2) - 1, 0);

/** Soft-L1 robust fit to source pixel errors using finite-difference Levenberg–Marquardt. */
export function optimize(evaluate: Residuals, seed: number[]) {
  let params = seed;
  let errors = evaluate(params);
  if (!errors) return null;
  let cost = loss(errors), damping = .001;
  for (let i = 0; i < 32; ++i) {
    const derivatives: number[][] = [];
    for (let j = 0; j < params.length; ++j) {
      const h = Math.max(1, Math.abs(params[j])) * 1e-5;
      const shifted = params.slice();
      shifted[j] += h;
      const perturbed = evaluate(shifted);
      if (!perturbed) return null;
      derivatives.push(perturbed.map((e, index) => (e - errors![index]) / h));
    }
    const weights = errors.map(e => 1 / Math.sqrt(1 + (e/4)**2));
    const rows = derivatives.map((column, j) => {
      const weighted = column.map((e, idx) => e * weights[idx]);
      const dot = (other: number[]) => other.reduce((s, e, k) => s + weighted[k]*e, 0);
      const row = derivatives.map(dot);
      row[j] += damping * Math.max(row[j], 1e-6);
      row.push(-dot(errors!));
      return row;
    });
    const delta = solve(rows);
    if (!delta) return null;
    const candidate = params.map((p, index) => p + delta[index]);
    const next = evaluate(candidate);
    const nextCost = next ? loss(next) : Infinity;
    if (Math.hypot(...delta) < 1e-6 && damping <= 1) return { params, cost };
    if (next && nextCost < cost) {
      if (cost - nextCost < 1e-8 * Math.max(cost, 1)) return { params: candidate, cost: nextCost };
      params = candidate;
      cost = nextCost;
      errors = next;
      damping = Math.max(1e-9, damping / 3);
    } else {
      damping *= 8;
    }
  }
  return null;
}
