export interface ShuttleObservation {
  readonly timeUs: number;
  readonly x: number;
  readonly y: number;
  readonly confidence: number;
}

function fitSegment(samples: readonly ShuttleObservation[], timeUs: number) {
  if (samples.length < 3) return null;
  const points = samples.map(({ timeUs: stamp, x, y }) => ({ t: (stamp - timeUs) / (1_000_000 / 30), x, y }));
  const count = points.length;
  const mean = points.reduce((total, point) => ({ t: total.t + point.t / count, x: total.x + point.x / count, y: total.y + point.y / count }),
    { t: 0, x: 0, y: 0 });
  const variance = points.reduce((total, point) => total + (point.t - mean.t) ** 2, 0);
  if (variance === 0) return null;
  const vx = points.reduce((total, point) => total + (point.t - mean.t) * (point.x - mean.x), 0) / variance;
  const vy = points.reduce((total, point) => total + (point.t - mean.t) * (point.y - mean.y), 0) / variance;
  const x = mean.x - mean.t * vx;
  const y = mean.y - mean.t * vy;
  const residual = points.reduce((total, point) => total + Math.hypot(point.x - x - vx * point.t, point.y - y - vy * point.t) / count, 0);
  return { x, y, vx, vy, speed: Math.hypot(vx, vy), residual };
}

/** Experimental two-segment comparison for image-space trajectories scaled to 1280 pixels wide. */
export function directionChangeCandidates(timesUs: readonly number[], observations: readonly ShuttleObservation[]): number[] {
  const usable = observations.filter(({ confidence }) => confidence >= 0.46);
  const candidates: { timeUs: number; score: number }[] = [];
  let start = 0;
  let end = 0;
  for (const timeUs of timesUs) {
    while (start < usable.length && usable[start].timeUs < timeUs - 200_001) start++;
    while (end < usable.length && usable[end].timeUs <= timeUs + 200_001) end++;
    const window = usable.slice(start, end);
    const before = fitSegment(window.filter((point) => point.timeUs < timeUs - 50_000), timeUs);
    const after = fitSegment(window.filter((point) => point.timeUs > timeUs + 50_000), timeUs);
    if (!before || !after || Math.max(before.residual, after.residual) > 9) continue;
    const gap = Math.hypot(before.x - after.x, before.y - after.y);
    const faster = Math.max(before.speed, after.speed);
    const slower = Math.min(before.speed, after.speed);
    if (gap > 35 || faster < 2.5 || faster > 40 || slower < 1) continue;
    const projection = (before.vx * after.vx + before.vy * after.vy) / (before.speed * after.speed);
    const cosine = Math.max(-1, Math.min(1, projection));
    const score = 1 - cosine + 0.32 * Math.min(1, Math.log(faster / slower)) - gap / 90;
    if (score >= 0.7) candidates.push({ timeUs, score });
  }

  const selected: number[] = [];
  for (const { timeUs } of candidates.sort((first, second) => second.score - first.score)) {
    if (selected.every((previous) => Math.abs(previous - timeUs) > 200_001)) selected.push(timeUs);
  }
  return selected.sort((first, second) => first - second);
}

export function compareStrokeTimes(reference: readonly number[], detected: readonly number[], toleranceUs: number) {
  const offsetsUs: number[] = [];
  let left = 0;
  let right = 0;
  // Match the earliest feasible pair. Moving either event later cannot improve the count for that earlier event.
  while (left < reference.length && right < detected.length) {
    const offset = detected[right] - reference[left];
    if (offset < -toleranceUs) right++;
    else if (offset > toleranceUs) left++;
    else {
      offsetsUs.push(offset);
      left++;
      right++;
    }
  }
  const matches = offsetsUs.length;
  const absolute = offsetsUs.map(Math.abs).sort((first, second) => first - second);
  const middle = Math.floor(matches / 2);
  return {
    referenceEvents: reference.length,
    detectedEvents: detected.length,
    matches,
    precision: detected.length ? matches / detected.length : null,
    recall: reference.length ? matches / reference.length : null,
    medianAbsoluteErrorUs: matches ? (absolute[middle] + absolute[Math.floor((matches - 1) / 2)]) / 2 : null,
  };
}
