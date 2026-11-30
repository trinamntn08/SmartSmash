import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { expect, it } from 'vitest';
import type { CalibrationInput, Outcome, Point, ShotCandidate, SourceSample } from '../../src/measurement/contracts';
import { calibrate } from '../../src/measurement/geometry';
import { evaluateShot } from '../../src/measurement/shot';
import { indexFrames } from '../../src/measurement/timing';
import reference from '../fixtures/collet-reference-v1.json';

const work = new URL('../../.tmp/reference/', import.meta.url);
const file = (name: string) => fileURLToPath(new URL(`collet-18142286/${name}`, work));
const hash = (algorithm: string, path: string) => createHash(algorithm).update(readFileSync(path)).digest('hex');
const videos = [
  { name: 'Video1Smash.mp4', shot: 'A. S. Rasmussen', figure: 'Figure4.txt', feature: 'centre of mass and cork', frames: 722 },
  { name: 'Video2Smash.mp4', shot: 'C.-L. Wang', figure: 'Figure5.txt', feature: 'centre of mass', frames: 150 },
] as const;

interface PositionSample extends Point {
  readonly relativeUs: number;
}

function valueOf<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.value;
}

function readPublishedPositions(): PositionSample[] {
  const [header, ...rows] = readFileSync(file('Figure3.txt'), 'utf8').trimEnd().split(/\r?\n/);
  expect(header.split('\t').slice(0, 3)).toEqual(['t (ms)', 'x (m)', 'y (m)']);
  return rows.flatMap((row) => {
    const columns = row.split('\t').slice(0, 3);
    if (columns.every((field) => !field.trim())) return [];
    if (columns.length !== 3 || columns.some((field) => !field.trim())) {
      throw new Error('Incomplete source trajectory row');
    }
    const [time, x, y] = columns.map((field) => Number(field.replace(',', '.')));
    if (![time, x, y].every(Number.isFinite)) throw new Error('Invalid source trajectory row');

    // The numeric spacing is in seconds. The published header says ms.
    return [{ relativeUs: Math.round(time * 1_000_000), x, y }];
  });
}

function benchmarkTrack(positions: readonly PositionSample[], sourceSha256: string) {
  const clip = { sourceSha256, trackId: 1 };
  const impactUs = 1000;
  const times = [impactUs - 1, impactUs + 1, ...positions.map(({ relativeUs }) => impactUs + relativeUs)];
  const samples: SourceSample[] = times.map((time, ordinal) => ({
    ordinal, ptsTicks: time, dtsTicks: time, presentationUs: time, durationTicks: 1,
    sync: ordinal === 0, exposure: 'distinct',
  }));
  const index = valueOf(indexFrames(clip, { numerator: 1, denominator: 1_000_000 }, samples, {
    schemaVersion: 1, clip, epoch: 'figure-3-numerical-zero', route: 'synthetic',
    segments: [{
      id: 'published-trace', evidenceId: 'collet-figure3-unit-inference',
      firstOrdinal: 0, lastOrdinal: samples.length - 1, ptsOriginTicks: 0, captureOriginUs: 0,
      rateNumerator: 1, rateDenominator: 1, tolerancePpm: 0,
    }],
  }));
  const [before, after, ...flight] = index.frames;
  const landmarks = [{ x: 50, y: 50 }, { x: 620, y: 420 }];
  const calibrationInput: CalibrationInput = {
    id: 'numerical-identity', revision: 1, sourceSha256, targetFrameId: before.id, framingId: 'numeric',
    cornersPx: [{ x: 40, y: 450 }, { x: 640, y: 450 }, { x: 640, y: 50 }, { x: 40, y: 50 }],
    cornersM: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }],
    cornerRadiusPx: [0, 0, 0, 0], relativeScaleTolerance: { x: 0, y: 0 },
    checkLength: { endpointsPx: [{ x: 140, y: 350 }, { x: 440, y: 350 }], lengthM: 3, toleranceM: 0 },
    landmarksPx: landmarks,
  };
  const calibration = valueOf(calibrate(calibrationInput));
  const candidate: ShotCandidate = {
    id: 'figure-3-diagnostic', revision: 1, sourceSha256, calibrationId: calibrationInput.id,
    calibrationRevision: 1, navigationFrameId: before.id, reviewState: 'reviewed',
    impact: { beforeFrameId: before.id, afterFrameId: after.id, evidence: 'contact' },
    framing: { framingId: calibrationInput.framingId, nearShotPx: landmarks, endPx: landmarks },
    plane: 'assumed', trackStatus: 'consistent',
    marks: positions.map(({ x, y }, i) => ({
      frameId: flight[i].id, pointPx: { x: 40 + x * 100, y: 450 - y * 100 }, radiusPx: 0, status: 'usable',
    })),
  };
  return evaluateShot(candidate, index, calibration);
}

function inspectRecording(video: (typeof videos)[number]) {
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_frames',
    '-show_entries', 'stream=codec_name,width,height,time_base,avg_frame_rate:frame=best_effort_timestamp',
    '-of', 'json', file(video.name),
  ], { encoding: 'utf8' })) as {
    streams: [{ codec_name: string; width: number; height: number; time_base: string; avg_frame_rate: string }];
    frames: { best_effort_timestamp: number }[];
  };
  const [stream] = probe.streams;
  expect(stream.codec_name).toBe('h264');
  expect(stream.avg_frame_rate).toBe('30/1');
  expect(stream.time_base).toBe('1/30000');
  expect(probe.frames).toHaveLength(video.frames);
  const ticks = probe.frames.map(({ best_effort_timestamp }) => best_effort_timestamp);
  const gaps = ticks.slice(1).map((time, i) => time - ticks[i]);
  expect(gaps.every((gap) => gap === 1000)).toBe(true);
  return {
    name: video.name, shot: video.shot, figure: video.figure, trackedFeature: video.feature,
    sha256: hash('sha256', file(video.name)),
    decodedFrames: ticks.length, codedDimensions: [stream.width, stream.height],
    presentationFps: 30, presentationIntervalUs: 1_000_000 / 30,
    captureTiming: 'unverified', figureDomain: 'distance',
    pairedEligible: false,
    eligibilityReasons: ['capture time for this exact file is unverified',
      'no independent flight-plane calibration and same-shot cork trace aligned to the 15–45 ms window'],
  };
}

it('checks the public Collet data and keeps unqualified recordings out of speed review', async () => {
  const files = Object.entries(reference.files).map(([name, expected]) => {
    expect(hash('md5', file(name)), name).toBe(expected);
    return { name, md5: expected, sha256: hash('sha256', file(name)) };
  });
  for (const { figure } of videos) {
    expect(readFileSync(file(figure), 'utf8').split(/\r?\n/)[0]).toMatch(/^r \(m\)\t/);
  }
  const positions = readPublishedPositions().filter(({ relativeUs }) => relativeUs >= 4000 && relativeUs <= 60_000);
  const intervals = positions.slice(1).map(({ relativeUs }, i) => relativeUs - positions[i].relativeUs)
    .sort((left, right) => left - right);
  const medianIntervalUs = intervals[Math.floor(intervals.length / 2)];
  expect(medianIntervalUs).toBe(338);
  const sha256 = hash('sha256', file('Figure3.txt'));
  const dense = benchmarkTrack(positions, sha256);
  expect(dense.measurement, JSON.stringify(dense.issues)).not.toBeNull();
  const full = dense.measurement!;
  expect(full.nominalKmh).toBeCloseTo(234.499, 3);
  expect(full.chordM * 120).toBeCloseTo(233.522, 3);

  const downsampling = [12, 24].map((stride) => {
    const phases = Array.from({ length: stride }, (_, offset) => {
      const markPositions = positions.filter((_, i) => i % stride === offset);
      const review = benchmarkTrack(markPositions, sha256);
      expect(review.measurement, JSON.stringify(review.issues)).not.toBeNull();
      return review.measurement!.nominalKmh;
    });
    return {
      stride, phases: phases.length, approximateFps: 1_000_000 / (medianIntervalUs * stride),
      minKmh: Math.min(...phases), maxKmh: Math.max(...phases),
      maxAbsDifferenceKmh: Math.max(...phases.map((speed) => Math.abs(speed - full.nominalKmh))),
    };
  });
  const cadenceControl = benchmarkTrack(positions.filter((_, i) => i % 49 === 0), sha256);
  expect(cadenceControl.measurement).toBeNull();
  expect(cadenceControl.issues).toContainEqual(expect.objectContaining({ code: 'mark-gap-too-wide' }));
  const recordings = videos.map(inspectRecording);
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  try {
    const address = server.httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Preview server did not provide a local port');
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage();
      for (const video of videos) {
        await page.goto(`http://127.0.0.1:${address.port}/`);
        await page.getByLabel('Local MP4', { exact: true }).setInputFiles(file(video.name));
        await page.getByRole('heading', { name: 'Automatic court analysis', exact: true }).waitFor();
        await page.getByTestId('review-frame').waitFor();
        expect(await page.getByRole('button', { name: 'Review shots', exact: true }).count()).toBe(0);

        await page.goto(`http://127.0.0.1:${address.port}/`);
        await page.getByText('Synthetic measurement tools', { exact: true }).click();
        await page.getByLabel('Recording', { exact: true }).setInputFiles(file(video.name));
        const incorrectManifest = fileURLToPath(new URL('../browser-fixtures/synthetic-smashes.timing.json', work));
        await page.getByLabel('Timing manifest', { exact: true }).setInputFiles(incorrectManifest);
        await page.getByRole('button', { name: 'Open recording', exact: true }).click();
        await page.getByRole('alert').getByText(/select the original MP4 that belongs to this timing manifest/i).waitFor();
        expect(await page.getByTestId('review-frame').count()).toBe(0);
      }
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }

  const report = {
    source: { doi: reference.doi, link: reference.record, license: reference.license, files },
    numericalBenchmark: {
      shot: 'T. Jr. Popov', trackedFeature: 'centre of mass', timeUnit: 'seconds inferred from sample cadence',
      timeOrigin: 'provisional published zero', calibration: 'synthetic pixel projection of published metric positions',
      windowMs: [15, 45], medianIntervalUs, pathM: full.pathM, nominalKmh: full.nominalKmh, chordKmh: full.chordM * 120,
      downsampling, cadenceControl: { approximateFps: 1_000_000 / (medianIntervalUs * 49), rejected: 'mark-gap-too-wide' },
      scope: 'calculation diagnostic',
    },
    recordings,
    chrome: { recordingsTested: videos.length, openedWithoutSpeedReview: videos.length, mismatchedManifestsRejected: videos.length },
    pairedSpeedComparisons: 0,
    pairedWinnerGroups: 0,
  };
  writeFileSync(new URL('collet-validation.json', work), JSON.stringify(report, null, 2) + '\n');
  console.log(`Published trajectory diagnostic: ${full.nominalKmh.toFixed(3)} km/h. ${videos.length} real clips opened without speed review. 0 paired accuracy comparisons.`);
}, 45_000);
