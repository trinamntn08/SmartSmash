import type { IndexedFrame } from '../measurement/contracts';

/** Find the indexed frame at a native video time after applying the container's clock offset. */
export function presentationPositionAt(frames: readonly IndexedFrame[], presentationUs: number): number {
  // The decoder rounds absolute PTS and the index rounds relative PTS. The results can differ by one microsecond.
  const timestamp = Math.round(presentationUs) + 1;
  let first = 0;
  let last = frames.length - 1;
  while (first < last) {
    const middle = Math.ceil((first + last) / 2);
    if (frames[middle].presentationUs <= timestamp) first = middle;
    else last = middle - 1;
  }
  return first;
}
