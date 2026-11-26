import { describe, expect, it } from 'vitest';
import recipe from '../fixtures/browser-v1.json';
import type { SourceSample } from '../../src/measurement/contracts';
import type { BrowserFixtureManifest } from '../../src/media/contracts';
import { parseFixtureManifest } from '../../src/media/fixture-manifest';

const fixture: BrowserFixtureManifest = {
  schemaVersion: 1,
  kind: 'smartsmash-synthetic-avc',
  sourceByteLength: 5000,
  codedWidth: recipe.width,
  codedHeight: recipe.height,
  timeBase: { numerator: 1, denominator: 125000 },
  captureMap: {
    schemaVersion: 1,
    clip: { sourceSha256: 'd'.repeat(64), trackId: 1 },
    route: 'synthetic',
    epoch: 'generated',
    segments: [{
      id: 'known-exposures',
      evidenceId: 'generator-and-probe',
      firstOrdinal: 0,
      lastOrdinal: recipe.frameCount - 1,
      ptsOriginTicks: 0,
      captureOriginUs: 0,
      rateNumerator: 1,
      rateDenominator: 1,
      tolerancePpm: 0,
    }],
  },
  samples: Array.from({ length: recipe.frameCount }, (_, ordinal) => ({
    ordinal,
    ptsTicks: ordinal * 1000,
    dtsTicks: ordinal * 1000,
    durationTicks: 1000,
    presentationUs: ordinal * 8000,
    sync: ordinal === 0,
    exposure: 'distinct',
  })),
};

function firstSample(overrides: Partial<SourceSample>): BrowserFixtureManifest {
  return { ...fixture, samples: [{ ...fixture.samples[0], ...overrides }, ...fixture.samples.slice(1)] };
}

describe('synthetic AVC manifests', () => {
  it('accepts a complete synthetic identity mapping and its sample metadata', () => {
    expect(parseFixtureManifest(structuredClone(fixture))).toEqual(fixture);
  });

  it('excludes extra fields from exported timing records and source samples', () => {
    const privateFields = { originalFilename: 'practice.mp4', privatePath: 'D:/Private/Practice', notes: 'private notes' };
    const manifest = {
      ...fixture,
      ...privateFields,
      timeBase: { ...fixture.timeBase, ...privateFields },
      captureMap: {
        ...fixture.captureMap,
        ...privateFields,
        clip: { ...fixture.captureMap.clip, ...privateFields },
        segments: fixture.captureMap.segments.map((segment) => ({ ...segment, ...privateFields })),
      },
      samples: fixture.samples.map((sample) => ({ ...sample, ...privateFields })),
    };
    expect(parseFixtureManifest(manifest)).toStrictEqual(fixture);
  });

  it.each([
    null,
    { ...fixture, schemaVersion: 2 },
    { ...fixture, samples: [] },
    firstSample({ ordinal: 1 }),
    firstSample({ dtsTicks: 1000 }),
    firstSample({ exposure: 'duplicate' }),
    firstSample({ presentationUs: 33333 }),
    { ...fixture, codedHeight: 480 },
    { ...fixture, captureMap: { ...fixture.captureMap, route: 'qualified' } },
    { ...fixture, captureMap: { ...fixture.captureMap, clip: { sourceSha256: 'invalid', trackId: 1 } } },
    { ...fixture, captureMap: { ...fixture.captureMap, segments: [{ ...fixture.captureMap.segments[0], rateDenominator: 8 }] } },
    { ...fixture, captureMap: { ...fixture.captureMap, segments: [{ ...fixture.captureMap.segments[0], evidenceId: '' }] } },
  ])('rejects invalid or unqualified timing metadata %#', (manifest) => {
    expect(() => parseFixtureManifest(manifest)).toThrow(expect.objectContaining({
      issue: expect.objectContaining({ code: 'media-invalid-manifest', stage: 'timing' }),
    }));
  });
});
