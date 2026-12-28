import type { Point, ShuttleCandidateSample, ShuttleTrackSample } from './ports.js';

export interface KalmanOptions {
  readonly width?: number;
  readonly confidenceWeight: number;
  readonly noisePx: number;
  readonly gateSigma: number;
  readonly covarianceScore?: number;
}

interface Detection {
  readonly image: Point;
  readonly aligned: Point;
  readonly confidence: number;
}

// Each axis shares the same position/velocity covariance, with no cross-axis terms.
interface State {
  readonly timeUs: number;
  readonly position: Point;
  readonly velocity: Point;
  readonly pp: number;
  readonly pv: number;
  readonly vv: number;
}

interface Seed {
  readonly state: State;
  readonly first: Detection;
  readonly history: readonly { index: number; sample: ShuttleTrackSample }[];
  readonly score: number;
}

const separation = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const toSource = (p: Point, offset: Point): Point => ({ x: p.x + offset.x, y: p.y + offset.y });

/** Project from the last observation, including the full elapsed time through a gap. */
function predict(s: State, timeUs: number, acceleration: number): State {
  const dt = (timeUs - s.timeUs) / 1e6;
  const q = acceleration ** 2;
  return {
    timeUs, velocity: s.velocity,
    position: { x: s.position.x + dt * s.velocity.x, y: s.position.y + dt * s.velocity.y },
    pp: s.pp + 2 * dt * s.pv + dt * dt * s.vv + q * dt ** 4 / 4,
    pv: s.pv + dt * s.vv + q * dt ** 3 / 2,
    vv: s.vv + q * dt * dt,
  };
}

function update(prior: State, aligned: Point, variance: number): State {
  const innovation = prior.pp + variance;
  const k = prior.pp / innovation;
  const kv = prior.pv / innovation;
  const dx = aligned.x - prior.position.x;
  const dy = aligned.y - prior.position.y;
  return {
    timeUs: prior.timeUs,
    position: { x: prior.position.x + k * dx, y: prior.position.y + k * dy },
    velocity: { x: prior.velocity.x + kv * dx, y: prior.velocity.y + kv * dy },
    pp: variance * k, pv: variance * kv, vv: prior.vv - kv * prior.pv,
  };
}

/**
 * Experimental constant-velocity association. Only selected raw observations become
 * point/segment. Predictions, posterior positions and their one-axis standard deviation
 * are inspection evidence, never interpolated measurements.
 */
export function trackKalmanCandidates(input: readonly ShuttleCandidateSample[], options: KalmanOptions): readonly ShuttleTrackSample[] {
  const { confidenceWeight, gateSigma, noisePx, width = 960, covarianceScore = 1 } = options;
  const scale = width / 960;
  const variance = noisePx ** 2;
  const accelerate = 14_000 * scale;
  const output: ShuttleTrackSample[] = input.map(({ frameId, timeUs, offset, cutBefore }) =>
    ({ frameId, timeUs, offset, cutBefore, point: null, segment: null }));
  let seeds: Seed[] = [];
  let current: State | undefined;
  let segment = 0;
  for (const [index, frame] of input.entries()) {
    const { timeUs, cutBefore } = frame;
    if (!frame.offset || cutBefore || (index > 0 && timeUs <= input[index - 1].timeUs)) {
      current = undefined;
      seeds = [];
      continue;
    }
    const offset = frame.offset;
    const sample = output[index];
    const candidates: Detection[] = frame.candidates.map(({ point, strength, confidence }) => ({
      image: point, aligned: { x: point.x - offset.x, y: point.y - offset.y },
      // YOLO uses 255 * score. Bright motion uses a luminance difference, a quality proxy.
      confidence: Math.max(0, Math.min(1, confidence ?? strength / 255)),
    }));
    function associate(last: State) {
      const prior = predict(last, timeUs, accelerate);
      const gate = gateSigma * Math.sqrt(variance + prior.pp);
      const radius = covarianceScore ? gate : width / 4;
      const seconds = (timeUs - last.timeUs) / 1e6;
      const ranked = candidates.flatMap((candidate) => {
        const distance = separation(prior.position, candidate.aligned);
        const displacement = separation(last.position, candidate.aligned);
        if (distance > gate || displacement > scale * (3 + 3000 * seconds)
          || displacement < scale * Math.min(1.25, 30 * seconds)) return [];
        // A plausible strike needs a fresh outgoing segment, not a smoothed U-turn.
        const dot = last.velocity.x * (candidate.aligned.x - last.position.x)
          + last.velocity.y * (candidate.aligned.y - last.position.y);
        if (displacement > noisePx && dot < -0.5 * displacement * Math.hypot(last.velocity.x, last.velocity.y)) return [];
        const score = confidenceWeight * candidate.confidence + (1 - confidenceWeight) * Math.max(0, 1 - distance / radius);
        return [{ candidate, score }];
      }).sort((a, b) => b.score - a.score);
      const best = ranked[0];
      if (!best || ranked.some(({ candidate, score }) => best.score - score < 0.01
        && separation(best.candidate.aligned, candidate.aligned) > noisePx)) return { prior };
      const state = update(prior, best.candidate.aligned, variance);
      const observation = {
        ...sample, point: best.candidate.image, predicted: toSource(prior.position, offset),
        filtered: toSource(state.position, offset), uncertaintyPx: Math.sqrt(state.pp),
      };
      return { prior, match: { observation, state, ...best } };
    }
    if (current && timeUs - current.timeUs <= 112_000) {
      const { prior, match } = associate(current);
      if (match) {
        output[index] = { ...match.observation, segment };
        current = match.state;
        seeds = [];
        continue;
      }
      output[index] = { ...sample, predicted: toSource(prior.position, offset), uncertaintyPx: Math.sqrt(prior.pp) };
    } else current = undefined;

    // Keep at most one hypothesis per candidate, including during a rejected reversal.
    const next = new Map<Detection, Seed>();
    for (const seed of seeds) {
      if (timeUs - seed.state.timeUs > 112_000 || seed.history.length >= 36) continue;
      const { match } = associate(seed.state);
      if (!match) continue;
      const prior = next.get(match.candidate);
      const score = seed.score + match.score;
      if (!prior || score > prior.score) next.set(match.candidate, {
        state: match.state, first: seed.first, score, history: [...seed.history, { index, sample: match.observation }],
      });
    }
    seeds = candidates.map((d) => next.get(d) ?? {
      first: d, score: confidenceWeight * d.confidence,
      history: [{ index, sample: { ...sample, point: d.image, filtered: d.image, uncertaintyPx: noisePx } }],
      state: {
        position: d.aligned, velocity: { x: 0, y: 0 }, timeUs,
        pp: variance, pv: 0, vv: (1500 * scale) ** 2,
      },
    });
    const ready = seeds.filter(({ history, first, state }) => history.length >= 4
      && timeUs - history[0].sample.timeUs >= 64_000 && separation(state.position, first.aligned) >= 12 * scale)
      .sort((a, b) => b.score - a.score);
    if (!ready[0] || (ready[1] && ready[0].score - ready[1].score < 0.01)) continue;
    current = ready[0].state;
    segment++;
    for (const item of ready[0].history) output[item.index] = { ...item.sample, segment };
    seeds = [];
  }
  return output;
}
