import type { FlightPositionM, Outcome, Pair, Point } from './contracts';
import { MAX_MEASUREMENT_GAP_US } from './timing';

export const WINDOW_START_US = 15_000;
export const WINDOW_END_US = 45_000;
const KMH_PER_METRE = 3.6 / ((WINDOW_END_US - WINDOW_START_US) / 1_000_000);

export interface TimedFlightSample {
  readonly frameId: string;
  readonly timeUs: number;
}

/** Supporting samples and endpoint interpolation weights for one contact time. */
export interface MeasurementWindow<T extends TimedFlightSample> {
  readonly timedMarks: readonly T[];
  readonly start: { readonly next: number; readonly weight: number };
  readonly end: { readonly previous: number; readonly weight: number };
}

export interface FlightPath {
  readonly endpoints: Pair<Point>;
  readonly pathM: number;
  readonly chordM: number;
  readonly lowerM: number;
  readonly upperM: number;
  readonly reversal: boolean;
}

export function findMeasurementWindow<T extends TimedFlightSample>(
  marks: readonly T[], impactUs: number,
): Outcome<MeasurementWindow<T>> {
  const startUs = impactUs + WINDOW_START_US;
  const endUs = impactUs + WINDOW_END_US;
  const nextStart = marks.findIndex(({ timeUs }) => timeUs >= startUs);
  const nextEnd = marks.findIndex(({ timeUs }) => timeUs >= endUs);
  if (nextStart < 0 || nextEnd < 0 || marks[0].timeUs > startUs) {
    return { ok: false, issue: {
      stage: 'tracking', code: 'window-uncovered', severity: 'blocking',
      message: 'Add clear cork marks covering both endpoints throughout the impact and timing ranges.',
    } };
  }

  const first = marks[nextStart].timeUs === startUs ? nextStart : nextStart - 1;
  const previousEnd = marks[nextEnd].timeUs === endUs ? nextEnd : nextEnd - 1;
  for (let position = first + 1; position <= nextEnd; position += 1) {
    if (marks[position].timeUs - marks[position - 1].timeUs > MAX_MEASUREMENT_GAP_US) {
      return { ok: false, issue: {
        stage: 'tracking', code: 'mark-gap-too-wide', severity: 'blocking',
        message: 'Add a clear cork mark to keep each measurement gap at or below 10 ms.', frameId: marks[position].frameId,
      } };
    }
  }

  const startWeight = first === nextStart ? 0 :
    (startUs - marks[first].timeUs) / (marks[nextStart].timeUs - marks[first].timeUs);
  const endWeight = previousEnd === nextEnd ? 0 :
    (endUs - marks[previousEnd].timeUs) / (marks[nextEnd].timeUs - marks[previousEnd].timeUs);
  return {
    ok: true,
    value: {
      timedMarks: marks.slice(first, nextEnd + 1),
      start: { next: nextStart - first, weight: startWeight },
      end: { previous: previousEnd - first, weight: endWeight },
    },
  };
}

function interpolate(left: FlightPositionM, right: FlightPositionM, weight: number): FlightPositionM {
  return {
    x: left.x + weight * (right.x - left.x),
    y: left.y + weight * (right.y - left.y),
    radiusM: left.radiusM + weight * (right.radiusM - left.radiusM),
  };
}

function hasReversed(left: FlightPositionM, middle: FlightPositionM, right: FlightPositionM): boolean {
  const incoming = { x: middle.x - left.x, y: middle.y - left.y };
  const outgoing = { x: right.x - middle.x, y: right.y - middle.y };
  const incomingLength = Math.hypot(incoming.x, incoming.y);
  const outgoingLength = Math.hypot(outgoing.x, outgoing.y);
  const incomingError = left.radiusM + middle.radiusM;
  const outgoingError = middle.radiusM + right.radiusM;
  const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
  const tolerance = incomingError * outgoingLength + outgoingError * incomingLength +
    incomingError * outgoingError + 1e-12 * incomingLength * outgoingLength;
  return dot < -tolerance;
}

export function measureFlightPath(
  window: MeasurementWindow<TimedFlightSample>, points: ReadonlyMap<string, FlightPositionM>,
): Outcome<FlightPath> {
  const marks: FlightPositionM[] = [];
  for (const { frameId } of window.timedMarks) {
    const point = points.get(frameId);
    if (!point) {
      return { ok: false, issue: {
        stage: 'tracking', code: 'flight-position-unavailable', severity: 'blocking', frameId,
        message: 'Provide a projected cork position for every frame in the measurement window.',
      } };
    }
    marks.push(point);
  }
  const first = interpolate(marks[0], marks[window.start.next], window.start.weight);
  const last = interpolate(marks[window.end.previous], marks[marks.length - 1], window.end.weight);
  const interiorStart = window.start.weight === 0 ? 1 : window.start.next;
  const interiorEnd = window.end.weight === 0 ? window.end.previous : window.end.previous + 1;
  const path = [first, ...marks.slice(interiorStart, interiorEnd), last];

  let pathM = 0;
  let lowerM = 0;
  let upperM = 0;
  let reversal = false;
  for (let position = 1; position < path.length; position += 1) {
    const left = path[position - 1];
    const right = path[position];
    const length = Math.hypot(right.x - left.x, right.y - left.y);
    const error = left.radiusM + right.radiusM;
    pathM += length;
    lowerM += Math.max(0, length - error);
    upperM += length + error;
    if (position > 1 && hasReversed(path[position - 2], left, right)) {
      reversal = true;
    }
  }
  return {
    ok: true,
    value: {
      endpoints: [{ x: first.x, y: first.y }, { x: last.x, y: last.y }],
      pathM, lowerM, upperM, reversal,
      chordM: Math.hypot(last.x - first.x, last.y - first.y),
    },
  };
}

export function speedKmhFromPathM(pathM: number): number {
  return pathM * KMH_PER_METRE;
}
