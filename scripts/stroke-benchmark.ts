export { directionChangeCandidates, type ShuttleObservation } from '../src/analysis/rally/direction-change.ts';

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
