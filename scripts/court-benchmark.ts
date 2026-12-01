import { distance, finitePoint, fitHomography, invertMatrix3, projectPoint, type Point, type Quad } from '../src/geometry/projective.ts';

interface Frame {
  readonly frameNumber: number;
  readonly timeUs: number;
  readonly width: number;
  readonly height: number;
}

export interface CourtObservation extends Frame {
  readonly frameId: string;
  readonly decision: string | null;
  readonly corners: Quad<Point> | null;
}

export interface CourtLabels extends Frame {
  readonly schemaVersion: 1;
  readonly sourceSha256: string;
  readonly reference: 'court' | 'no-court';
  readonly courtSizeM: { readonly width: number; readonly length: number };
  readonly landmarks: readonly { readonly id: string; readonly image: Point; readonly court: Point }[];
}

function validLandmarks(labels: CourtLabels) {
  const { landmarks, reference, courtSizeM, width, height } = labels;
  if (!Array.isArray(landmarks) || (reference !== 'court' && reference !== 'no-court')
    || (reference === 'court') !== (landmarks.length > 0) || !courtSizeM
    || ![courtSizeM.width, courtSizeM.length].every((extent) => Number.isFinite(extent) && extent > 0)) return false;
  return landmarks.every((landmark) => landmark && typeof landmark.id === 'string' && landmark.id.trim()
    && landmark.image && finitePoint(landmark.image) && landmark.image.x >= 0 && landmark.image.x < width
    && landmark.image.y >= 0 && landmark.image.y < height && landmark.court && finitePoint(landmark.court)
    && landmark.court.x >= 0 && landmark.court.x <= courtSizeM.width
    && landmark.court.y >= 0 && landmark.court.y <= courtSizeM.length)
    && new Set(landmarks.map(({ id }) => id)).size === landmarks.length;
}

function distribution(values: number[]) {
  values.sort((a, b) => a - b);
  if (values.length === 0) return { median: null, p90: null };
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2 === 0 ? (values[middle - 1] + values[middle]) / 2 : values[middle];
  return { median, p90: values[Math.ceil(values.length * 0.9) - 1] };
}

type LandmarkError = { readonly id: string; readonly court: Point; readonly errorPx: number; readonly errorM: number };

function summarize(errors: readonly LandmarkError[]) {
  return { count: errors.length, pixels: distribution(errors.map(({ errorPx }) => errorPx)),
    metres: distribution(errors.map(({ errorM }) => errorM)) };
}

export function scoreCourtFrame(labels: CourtLabels, observation: CourtObservation) {
  if (!labels || labels.schemaVersion !== 1 || typeof labels.sourceSha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(labels.sourceSha256)
    || ![labels.frameNumber, labels.width, labels.height].every((value) => Number.isSafeInteger(value) && value > 0)
    || !Number.isSafeInteger(labels.timeUs) || labels.timeUs < 0 || !validLandmarks(labels)) {
    throw new Error('Provide valid court labels with a source hash, frame, image size, court size and distinct landmarks.');
  }
  if (!observation || typeof observation.frameId !== 'string' || !observation.frameId.startsWith(`${labels.sourceSha256}:`)) {
    throw new Error('The labels and replay observation identify different recordings.');
  }
  if (labels.frameNumber !== observation.frameNumber || labels.timeUs !== observation.timeUs
    || labels.width !== observation.width || labels.height !== observation.height) {
    throw new Error('The labels and replay observation identify different presentation frames or image sizes.');
  }

  const { frameId, frameNumber, timeUs, decision, corners } = observation;
  const frame = { frameId, frameNumber, timeUs, decision, reference: labels.reference, labeledLandmarks: labels.landmarks.length };
  if (!corners) {
    const withheld = decision?.startsWith('Court unavailable');
    const outcome = withheld ? (labels.reference === 'no-court' ? 'correct-withhold' : 'missed-court') : 'no-observation';
    return { ...frame, outcome, metrics: null };
  }
  if (labels.reference === 'no-court') return { ...frame, outcome: 'unexpected-detection', metrics: null };

  const { width, length } = labels.courtSizeM;
  const imageToCourt = Array.isArray(corners) && corners.length === 4 && corners.every((point) => point && finitePoint(point))
    ? fitHomography(corners, [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: length }, { x: 0, y: length }])
    : null;
  const courtToImage = imageToCourt && invertMatrix3(imageToCourt);
  if (!imageToCourt || !courtToImage) return { ...frame, outcome: 'invalid-geometry', metrics: null };

  const errors: LandmarkError[] = [];
  for (const { id, image, court } of labels.landmarks) {
    const expectedImage = projectPoint(courtToImage, court);
    const estimatedCourt = projectPoint(imageToCourt, image);
    if (!expectedImage || !estimatedCourt) return { ...frame, outcome: 'invalid-geometry', metrics: null };
    errors.push({ id, court, errorPx: distance(image, expectedImage), errorM: distance(court, estimatedCourt) });
  }
  return {
    ...frame, outcome: 'scored',
    landmarks: errors,
    metrics: { all: summarize(errors), near: summarize(errors.filter(({ court }) => court.y < length / 2)),
      far: summarize(errors.filter(({ court }) => court.y > length / 2)) },
  };
}
