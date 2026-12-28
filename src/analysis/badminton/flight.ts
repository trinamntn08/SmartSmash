import { calibrateFlightCamera, netYM, project, widthM, type FlightCamera } from './flight-camera.js';
import { crossing, fitTrajectory, type FlightModel, type FlightObservation } from './flight-fit.js';
import { advance, gravity, type State } from './flight-physics.js';
import type { ContactEvent, DetectedCourt, FlowContext, FlowOutcome, Point, ShuttleTrackSample } from './ports.js';

export interface FlightEstimate {
  readonly frameId: string;
  readonly startUs: number;
  readonly endUs: number;
  readonly observedCount: number;
  readonly reason: string | null;
  readonly residualPx: number | null;
  readonly angleDeg: number | null;
  readonly clearanceM: number | null;
  readonly crossingUs: number | null;
  /** Fitted floor intersection inside observation support. Never an adjudicated landing. */
  readonly landingM: Point | null;
  readonly convergedStarts: number;
  readonly dragSensitivityKmh: number | null;
  readonly alternateSpeedsKmh: readonly number[];
  readonly samples: readonly FlightSample[];
}

interface FlightSample {
  readonly frameId: string;
  readonly timeUs: number;
  readonly point: Point;
  readonly speedKmh: number;
  readonly heightM: number;
  readonly floorM: Point;
  readonly residualPx: number;
}

/** Separate research schema. Never admissible as a measured cork or an eligible speed. */
export interface FlightAnalysis {
  readonly qualification: 'development';
  readonly timeBasis: 'presentation';
  readonly model: FlightModel;
  readonly dragPerM: number;
  readonly camera: FlightCamera;
  readonly flights: readonly FlightEstimate[];
}

interface FlightInput {
  readonly court: DetectedCourt;
  readonly flight: readonly ShuttleTrackSample[];
  readonly contacts?: readonly ContactEvent[];
}

export interface FitSettings {
  readonly model: FlightModel;
  readonly terminalMps: number;
  readonly cameraTolerancePx: number;
  readonly maxErrorPx: number;
  readonly minSpanMs: number;
}

function segments({ flight, contacts }: FlightInput) {
  const edges = (contacts ?? []).map(event => event.timeUs).sort((a, b) => a - b);
  const groups: FlightObservation[][] = [];
  let active: FlightObservation[] | undefined;
  let previous: number | null = null, edge = 0;
  for (const { frameId, timeUs, point, segment, cutBefore, offset } of flight) {
    if (cutBefore || !offset) active = undefined;
    while (edge < edges.length && edges[edge] <= timeUs) {
      active = undefined;
      edge++;
    }
    if (!point || segment === null || !offset) continue;
    if (!active || previous !== segment || timeUs - active.at(-1)!.timeUs > 100_000) {
      active = [];
      groups.push(active);
    }
    active.push({ frameId, timeUs, offset, pixel: { x: point.x - offset.x, y: point.y - offset.y } });
    previous = segment;
  }
  return groups;
}

function estimate(camera: FlightCamera, points: FlightObservation[], settings: FitSettings, drag: number): FlightEstimate {
  const { model, minSpanMs, maxErrorPx } = settings;
  const { frameId, timeUs: startUs, pixel } = points[0];
  const endUs = points.at(-1)!.timeUs;
  const duration = (endUs - startUs) / 1e6;
  const summary = { frameId, startUs, endUs, observedCount: points.length };
  const reject = (reason: string, residualPx: number | null = null): FlightEstimate => ({
    ...summary, reason, residualPx, samples: [], angleDeg: null, clearanceM: null, landingM: null,
    crossingUs: null, convergedStarts: 0, dragSensitivityKmh: null, alternateSpeedsKmh: [],
  });
  if (points.length < 8 || duration < minSpanMs / 1000 || duration > 3) {
    return reject('Need a single flight with enough observed points and time support.');
  }
  if (!points.some(s => Math.hypot(s.pixel.x - pixel.x, s.pixel.y - pixel.y) >= 20)) {
    return reject('The visible motion is too small to constrain flight depth.');
  }
  const [x, y] = camera.originM;
  if (model === 'planar' && Math.abs(x - widthM / 2) <= Math.abs(y - netYM) * 2) {
    return reject('The straight-lane model requires a side-on view.');
  }
  if (model === 'planar') {
    // A very different depth can conceal cross-court motion at only a few pixels of residual.
    // Require an unconstrained fit consistent with a straight lane before constraining vx to zero.
    const free = fitTrajectory(camera, points, 'drag', drag);
    const last = free && advance(free.initial, duration, drag);
    if (!free || !last || Math.abs(last.p[0] - free.initial.p[0]) > .2) {
      return reject('A free-flight fit could not establish a straight lane within 20 cm.');
    }
  }
  const fit = fitTrajectory(camera, points, model, drag);
  if (!fit) return reject('No stable physically plausible trajectory converged.');
  const { initial, dragSensitivityKmh, alternateSpeedsKmh, convergedStarts } = fit;
  const samples: FlightSample[] = [];
  let state: State | null = initial, lastUs = startUs;
  for (const observation of points) {
    const { frameId, timeUs, offset, pixel } = observation;
    state = advance(state, (timeUs - lastUs) / 1e6, drag);
    const p = state && project(camera, state.p);
    if (!p || !state || state.p[2] < -.15 || state.p[2] > 10) return reject('Flight leaves the supported volume.');
    lastUs = timeUs;
    const [x, y, heightM] = state.p;
    samples.push({
      frameId, timeUs, heightM, floorM: { x, y }, speedKmh: Math.hypot(...state.v) * 3.6,
      point: { x: p.x + offset.x, y: p.y + offset.y },
      residualPx: Math.hypot(p.x - pixel.x, p.y - pixel.y),
    });
  }
  const residualPx = Math.sqrt(samples.reduce((sum, s) => sum + s.residualPx ** 2, 0) / samples.length);
  if (!(residualPx <= maxErrorPx)) return reject('Reprojection error is too large.', residualPx);
  const net = crossing(initial, 1, netYM, duration, drag);
  const inWidth = net && net.p[0] >= 0 && net.p[0] <= widthM;
  // Approximate tape sag with a parabola through the posts and midpoint.
  const clearanceM = net && inWidth ? net.p[2] - 1.524 - .026 * (2 * net.p[0] / widthM - 1) ** 2 : null;
  if (model === 'net-plane' && (clearanceM === null || clearanceM <= 0 ||
    (initial.p[1] - netYM) * (state.p[1] - netYM) >= 0)) {
    return reject('The observed interval does not support a crossing above the net.', residualPx);
  }
  const floor = state.p[2] <= 0 ? crossing(initial, 2, 0, duration, drag) : null;
  const [vx, vy, vz] = initial.v;
  return {
    ...summary, residualPx, samples, reason: null, convergedStarts, dragSensitivityKmh, alternateSpeedsKmh,
    angleDeg: Math.atan2(-vz, Math.hypot(vx, vy)) * 180 / Math.PI, clearanceM,
    crossingUs: net && inWidth ? Math.round(startUs + net.seconds * 1e6) : null,
    landingM: floor ? { x: floor.p[0], y: floor.p[1] } : null,
  };
}

export async function reconstructFlight(input: FlightInput, settings: FitSettings,
  { signal, onProgress, source, frames }: FlowContext): Promise<FlowOutcome<FlightAnalysis>> {
  signal.throwIfAborted();
  const camera = calibrateFlightCamera(input.court, source.width, source.height, settings.cameraTolerancePx);
  if (!camera) return { status: 'insufficient-evidence', reason: 'Court geometry cannot constrain a consistent camera.' };
  const clock = new Map(frames.map(f => [f.id, f.presentationUs]));
  if (input.contacts?.some(({frameId,timeUs,earliestUs,latestUs}) =>
    clock.get(frameId)!==timeUs || ![timeUs,earliestUs,latestUs].every(Number.isSafeInteger)
    || earliestUs>timeUs || latestUs<timeUs)) {
    return { status: 'unsupported-input', reason: 'Contact evidence does not match recording frames.' };
  }
  if (input.flight.some(({ frameId, timeUs, point, offset }, i) => clock.get(frameId) !== timeUs ||
    !Number.isSafeInteger(timeUs) || i > 0 && timeUs <= input.flight[i - 1].timeUs ||
    point && !(point.x >= 0 && point.x < source.width && point.y >= 0 && point.y < source.height) ||
    offset && !(Number.isFinite(offset.x) && Number.isFinite(offset.y)))) {
    return { status: 'unsupported-input', reason: 'Flight observations do not match ordered recording frames.' };
  }
  const groups = segments(input);
  if (!groups.length) return { status: 'insufficient-evidence', reason: 'No aligned observations for a flight.' };
  const flights: FlightEstimate[] = [];
  const dragPerM = settings.model === 'gravity' ? 0 : gravity / settings.terminalMps ** 2;
  let previousYield = performance.now();
  for (const [i, points] of groups.entries()) {
    if (performance.now() - previousYield >= 12) {
      await new Promise(resolve => setTimeout(resolve, 0));
      previousYield = performance.now();
    }
    signal.throwIfAborted();
    flights.push(estimate(camera, points, settings, dragPerM));
    onProgress(i + 1, groups.length);
  }
  return { status: 'ok', value: {
    qualification: 'development', timeBasis: 'presentation', model: settings.model, camera, dragPerM, flights,
  } };
}
