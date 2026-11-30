import type { ReplaySpeedWindow } from '../../measurement/automatic-speed';
import type { IndexedFrame } from '../../measurement/contracts';
import { isMeasurementFrame, MAX_MEASUREMENT_GAP_US } from '../../measurement/timing';

export interface ContactEvent {
  readonly timeUs: number;
  readonly earliestUs: number;
  readonly latestUs: number;
  readonly frameId: string;
  readonly kind: 'serve' | 'return';
  readonly side: 'near' | 'far' | null;
  readonly confidence: 'high' | 'medium';
  readonly evidence: readonly string[];
}

export interface ContactAnalysis {
  readonly qualification: 'development' | 'qualified';
  readonly reviewedThroughUs: number | null;
  readonly complete: boolean;
  readonly partialFromUs: number | null;
  readonly events: readonly ContactEvent[];
}

export type ShotCountView =
  | { readonly status: 'analyzing' }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'partial' | 'confirmed'; readonly count: number };


export type ReplaySpeedIndex =
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'analyzing' }
  | { readonly status: 'ready'; readonly windows: readonly ReplaySpeedWindow[] };

export type ReplaySpeedView =
  | { readonly status: 'idle' }
  | { readonly status: 'analyzing' }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'measured'; readonly kmh: number };

function prefixLength<T>(entries: readonly T[], includes: (entry: T) => boolean): number {
  let left = 0;
  let right = entries.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (includes(entries[middle])) left = middle + 1;
    else right = middle;
  }
  return left;
}

export function shotCountAt(analysis: ContactAnalysis | undefined, timeUs: number): ShotCountView {
  if (!analysis) return { status: 'analyzing' };
  if (analysis.qualification !== 'qualified') {
    return { status: 'unavailable', reason: 'Automatic contact detection has yet to be validated on match recordings.' };
  }
  if (analysis.reviewedThroughUs === null || timeUs > analysis.reviewedThroughUs) {
    return analysis.complete
      ? { status: 'unavailable', reason: 'Contact analysis could not reach this frame.' }
      : { status: 'analyzing' };
  }
  const count = prefixLength(analysis.events, (event) => event.timeUs <= timeUs);
  if (analysis.partialFromUs !== null && analysis.partialFromUs <= timeUs) {
    return count > 0 ? { status: 'partial', count }
      : { status: 'unavailable', reason: 'There is too little contact evidence through this frame.' };
  }
  return { status: 'confirmed', count };
}

export function recordingSpeedIndex(frames: readonly IndexedFrame[]): ReplaySpeedIndex {
  const captures = frames.filter(isMeasurementFrame);
  if (captures.length < 2) {
    return { status: 'unavailable', reason: 'The recording does not provide verified capture timing for shuttle speed.' };
  }
  const closeExposures = captures.some((frame, index) => {
    const prior = captures[index - 1];
    return prior && frame.segmentId === prior.segmentId && frame.captureUs > prior.captureUs
      && frame.captureUs - prior.captureUs <= MAX_MEASUREMENT_GAP_US;
  });
  if (!closeExposures) {
    return { status: 'unavailable', reason: 'The captured frames are too far apart for the smash speed window.' };
  }
  return { status: 'unavailable', reason: 'The airborne shuttle needs a verified metric flight plane for speed.' };
}

export function speedAt(index: ReplaySpeedIndex, timeUs: number): ReplaySpeedView {
  if (index.status !== 'ready') return index;
  const last = index.windows[prefixLength(index.windows, (window) => window.startUs <= timeUs) - 1];
  return last && timeUs < last.endUs ? { status: 'measured', kmh: last.kmh } : { status: 'idle' };
}
