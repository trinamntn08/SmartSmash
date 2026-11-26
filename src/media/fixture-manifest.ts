import type { BrowserFixtureManifest } from './contracts';
import type { SourceSample } from '../measurement/contracts';
import { MediaError } from './media-error';
import recipe from '../../tests/fixtures/browser-v1.json';

export const MAX_RECORDING_BYTES = 16 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const FRAME_DURATION_US = 1_000_000 / recipe.framesPerSecond;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function integer(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function parseSample(value: unknown, ordinal: number, durationTicks: number): SourceSample {
  const ptsTicks = ordinal * durationTicks;
  const presentationUs = ordinal * FRAME_DURATION_US;
  if (!object(value) || value.ordinal !== ordinal || value.ptsTicks !== ptsTicks
    || value.dtsTicks !== ptsTicks || value.presentationUs !== presentationUs
    || value.durationTicks !== durationTicks || typeof value.sync !== 'boolean'
    || value.exposure !== 'distinct' || value.duplicateOfOrdinal !== undefined) {
    throw invalidManifest();
  }
  return { ordinal, ptsTicks, dtsTicks: ptsTicks, presentationUs, durationTicks, sync: value.sync, exposure: 'distinct' };
}

function invalidManifest(): MediaError {
  return new MediaError('timing', 'media-invalid-manifest',
    'Use the timing manifest generated with this synthetic recording.');
}

export function parseFixtureManifest(value: unknown): BrowserFixtureManifest {
  if (!object(value) || value.schemaVersion !== 1 || value.kind !== 'smartsmash-synthetic-avc'
    || !integer(value.sourceByteLength, 1) || value.sourceByteLength > MAX_RECORDING_BYTES
    || value.codedWidth !== recipe.width || value.codedHeight !== recipe.height
    || !object(value.timeBase) || value.timeBase.numerator !== 1 || !integer(value.timeBase.denominator, 1)
    || !Array.isArray(value.samples) || value.samples.length !== recipe.frameCount) {
    throw invalidManifest();
  }
  const durationTicks = value.timeBase.denominator / recipe.framesPerSecond;
  if (!integer(durationTicks, 1) || !Number.isSafeInteger(durationTicks * recipe.frameCount)) {
    throw invalidManifest();
  }
  const map = value.captureMap;
  if (!object(map) || map.schemaVersion !== 1 || map.route !== 'synthetic'
    || typeof map.epoch !== 'string' || !map.epoch.trim()
    || !object(map.clip) || typeof map.clip.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(map.clip.sourceSha256)
    || !integer(map.clip.trackId, 1) || !Array.isArray(map.segments) || map.segments.length !== 1) {
    throw invalidManifest();
  }
  const segment: unknown = map.segments[0];
  if (!object(segment) || typeof segment.id !== 'string' || !segment.id.trim()
    || typeof segment.evidenceId !== 'string' || !segment.evidenceId.trim()
    || segment.firstOrdinal !== 0 || segment.lastOrdinal !== value.samples.length - 1
    || segment.ptsOriginTicks !== 0 || segment.captureOriginUs !== 0
    || segment.rateNumerator !== 1 || segment.rateDenominator !== 1 || segment.tolerancePpm !== 0) {
    throw invalidManifest();
  }
  return {
    schemaVersion: 1,
    kind: 'smartsmash-synthetic-avc',
    sourceByteLength: value.sourceByteLength,
    codedWidth: recipe.width,
    codedHeight: recipe.height,
    timeBase: { numerator: 1, denominator: value.timeBase.denominator },
    captureMap: {
      schemaVersion: 1,
      clip: { sourceSha256: map.clip.sourceSha256, trackId: map.clip.trackId },
      route: 'synthetic',
      epoch: map.epoch,
      segments: [{
        id: segment.id,
        evidenceId: segment.evidenceId,
        firstOrdinal: 0,
        lastOrdinal: recipe.frameCount - 1,
        ptsOriginTicks: 0,
        captureOriginUs: 0,
        rateNumerator: 1,
        rateDenominator: 1,
        tolerancePpm: 0,
      }],
    },
    samples: Array.from(value.samples, (sample, ordinal) => parseSample(sample, ordinal, durationTicks)),
  };
}

export async function readFixtureManifest(file: File): Promise<BrowserFixtureManifest> {
  if (file.size > MAX_MANIFEST_BYTES) throw invalidManifest();
  try {
    return parseFixtureManifest(JSON.parse(await file.text()));
  } catch {
    throw invalidManifest();
  }
}
