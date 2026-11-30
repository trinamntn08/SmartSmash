import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { BrowserFixtureManifest } from '../../src/media/contracts';
import fixture from '../fixtures/browser-v1.json' with { type: 'json' };

const fixtureDirectory = new URL('../../.tmp/browser-fixtures/', import.meta.url);
const recording = fileURLToPath(new URL('synthetic-smashes.mp4', fixtureDirectory));
const timing = fileURLToPath(new URL('synthetic-smashes.timing.json', fixtureDirectory));
const retimed = fileURLToPath(new URL('unverified-retimed.mp4', fixtureDirectory));
const linkedOrigin = 'https://clips.example';

type SourcePoint = readonly number[];

async function readManifest(): Promise<BrowserFixtureManifest> {
  return JSON.parse(await readFile(timing, 'utf8'));
}

function sourceFrameId(manifest: BrowserFixtureManifest, frameNumber: number): string {
  const { trackId, sourceSha256 } = manifest.captureMap.clip;
  return `${sourceSha256}:${trackId}:${frameNumber - 1}`;
}

async function importFixture(page: Page, withPrivateMetadata = false) {
  await page.goto('/');
  return openFixture(page, withPrivateMetadata);
}

async function openFixture(page: Page, withPrivateMetadata = false) {
  await page.getByText('Synthetic measurement tools', { exact: true }).click();
  await page.getByLabel('Recording', { exact: true }).setInputFiles(recording);
  const manifestField = page.getByLabel('Timing manifest', { exact: true });
  const parsed = await readManifest();
  if (withPrivateMetadata) {
    const withExtras = {
      ...parsed,
      originalFilename: 'private-top-level.mp4',
      captureMap: {
        ...parsed.captureMap,
        originalFilename: 'private-map.mp4',
        clip: { ...parsed.captureMap.clip, originalFilename: 'private-clip.mp4' },
      },
      samples: parsed.samples.map((sample) => ({ ...sample, originalFilename: 'private-frame.mp4' })),
    };
    await manifestField.setInputFiles({
      name: 'practice.timing.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(withExtras)),
    });
  } else {
    await manifestField.setInputFiles(timing);
  }
  await page.getByRole('button', { name: 'Open recording', exact: true }).click();
  await expect(page.getByText('Synthetic practice fixture', { exact: true }).first()).toBeVisible();
  return parsed;
}

async function goToFrame(page: Page, manifest: BrowserFixtureManifest, frameNumber: number) {
  const field = page.getByRole('spinbutton', { name: 'Frame number', exact: true });
  await field.fill(String(frameNumber));
  await field.press('Enter');
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', sourceFrameId(manifest, frameNumber));
}

async function placePoint(page: Page, [x, y]: SourcePoint) {
  await page.getByLabel('Source X', { exact: true }).fill(String(x));
  await page.getByLabel('Source Y', { exact: true }).fill(String(y));
  await page.getByRole('button', { name: 'Place mark', exact: true }).click();
}

async function clickPoint(page: Page, [x, y]: SourcePoint) {
  const canvas = page.getByTestId('review-frame');
  const rect = await canvas.boundingBox();
  if (!rect) throw new Error('The video frame is not visible.');
  await canvas.click({ position: { x: x / fixture.width * rect.width, y: y / fixture.height * rect.height } });
}

async function placeSlot(page: Page, slot: string, point: SourcePoint) {
  await page.getByRole('button', { name: slot, exact: true }).click();
  await placePoint(page, point);
}

async function calibrateFixture(page: Page, manifest: BrowserFixtureManifest) {
  const { target } = fixture;
  await goToFrame(page, manifest, target.frame);
  await page.getByLabel('Target width (m)', { exact: true }).fill(String(target.widthM));
  await page.getByLabel('Target height (m)', { exact: true }).fill(String(target.heightM));
  await page.getByLabel('Check length (m)', { exact: true }).fill(String(target.checkLengthM));
  const names = ['Bottom-left corner', 'Bottom-right corner', 'Top-right corner', 'Top-left corner'];
  for (const [index, point] of target.corners.entries()) await placeSlot(page, names[index], point);
  await placeSlot(page, 'Check length start', target.checkPoints[0]);
  await placeSlot(page, 'Check length end', target.checkPoints[1]);
  await placeSlot(page, 'Target landmark 1', target.landmarks[0]);
  await placeSlot(page, 'Target landmark 2', target.landmarks[1]);
  await goToFrame(page, manifest, fixture.frameCount);
  await placeSlot(page, 'End landmark 1', target.landmarks[0]);
  await placeSlot(page, 'End landmark 2', target.landmarks[1]);
  await page.getByRole('button', { name: 'Confirm calibration', exact: true }).click();
}

function corkPoint(shot: (typeof fixture.shots)[number], offset: number): SourcePoint {
  const elapsedSeconds = (offset - 0.5) / fixture.framesPerSecond;
  return [fixture.cork.startX + fixture.cork.pixelsPerMetre * shot.speedMps * elapsedSeconds, fixture.cork.y];
}

async function beginShot(page: Page, manifest: BrowserFixtureManifest, shot: (typeof fixture.shots)[number]) {
  await goToFrame(page, manifest, shot.before);
  await page.getByRole('button', { name: 'Add shot', exact: true }).click();
}

async function bracketShot(page: Page, manifest: BrowserFixtureManifest, before: number, after: number) {
  await goToFrame(page, manifest, before);
  await page.getByRole('button', { name: 'Mark last pre-contact frame', exact: true }).click();
  await goToFrame(page, manifest, after);
  await page.getByLabel('Impact evidence', { exact: true }).selectOption({ label: 'Departure' });
  await page.getByRole('button', { name: 'Mark first contact frame', exact: true }).click();
}

async function markShot(page: Page, manifest: BrowserFixtureManifest, shot: (typeof fixture.shots)[number], checkPixels = false) {
  await beginShot(page, manifest, shot);
  await placeSlot(page, 'Shot landmark 1', fixture.target.landmarks[0]);
  await placeSlot(page, 'Shot landmark 2', fixture.target.landmarks[1]);
  await bracketShot(page, manifest, shot.before, shot.before + 1);
  for (let offset = 1; offset <= 7; offset += 1) {
    await goToFrame(page, manifest, shot.before + offset);
    const point = corkPoint(shot, offset);
    if (checkPixels && offset === 3) {
      const canvas = page.getByTestId('review-frame');
      const pixel = await canvas.evaluate((element, [x, y]) => Array.from(
        (element as HTMLCanvasElement).getContext('2d')!.getImageData(Math.round(x), Math.round(y), 1, 1).data,
      ), point);
      expect(Math.min(...pixel.slice(0, 3))).toBeGreaterThan(215);
      await page.getByLabel('Zoom', { exact: true }).selectOption('150');
      await page.getByRole('button', { name: 'Mark cork', exact: true }).click();
      await clickPoint(page, point);
      await page.getByLabel('Zoom', { exact: true }).selectOption('100');
    } else {
      await placeSlot(page, 'Mark cork', point);
    }
  }
  await page.getByRole('button', { name: 'Evaluate shot', exact: true }).click();
}

async function finalize(page: Page) {
  await page.getByRole('button', { name: 'Finish review', exact: true }).click();
}

async function openLinkDialog(page: Page) {
  await page.getByRole('button', { name: 'Open link', exact: true }).click();
  return page.getByRole('dialog', { name: 'Open link', exact: true });
}

test('offers YouTube playback on paste and keeps reference bookmarks separate', async ({ page, baseURL }) => {
  const appOrigin = new URL('/', baseURL).origin;
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== appOrigin) requests.push(request.url());
  });
  await page.setViewportSize({ width: 390, height: 650 });
  await page.goto('/');
  const dialog = await openLinkDialog(page);
  await dialog.getByRole('textbox', { name: 'Video URL' }).fill('https://youtu.be/aB1cD2eF3_4?t=83');
  const youtubeUrl = 'https://www.youtube.com/watch?v=aB1cD2eF3_4&t=83s';
  const watch = dialog.getByRole('link', { name: 'Open on YouTube', exact: true });
  await expect(watch).toBeInViewport();
  await expect(watch).toHaveAttribute('href', youtubeUrl);
  expect(requests).toEqual([]);
  await page.context().route(youtubeUrl, (route) => route.fulfill({ body: 'YouTube playback destination' }));
  const [popup] = await Promise.all([page.waitForEvent('popup'), watch.click()]);
  await expect(popup).toHaveURL(youtubeUrl);
  await popup.close();
  await page.bringToFront();

  await dialog.getByRole('button', { name: 'Add YouTube reference', exact: true }).click();
  const reference = page.getByRole('region', { name: 'YouTube reference', exact: true });
  await expect(reference.getByRole('heading', { name: 'YouTube reference', exact: true })).toBeFocused();
  await expect(dialog.getByRole('status').filter({ hasText: 'YouTube reference added.' })).toBeAttached();
  await expect(watch).toHaveAttribute('href', youtubeUrl);
  expect(page.context().pages()).toHaveLength(1);
  await reference.getByLabel('Bookmark time', { exact: true }).fill('1:35');
  await reference.getByLabel('Bookmark note', { exact: true }).fill('Clear view of the doubles court');
  await reference.getByRole('button', { name: 'Add bookmark', exact: true }).click();
  await expect(reference.getByRole('link', { name: 'Open 1:35 on YouTube', exact: true })).toHaveAttribute('href',
    'https://www.youtube.com/watch?v=aB1cD2eF3_4&t=95s');
  await expect(reference).toContainText('Clear view of the doubles court');
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('keeps development annotations separate and automatically analyzes an attached MP4', async ({ page }) => {
  const manifest = await importFixture(page);
  await goToFrame(page, manifest, 10);
  const youtubeUrl = 'https://www.youtube.com/watch?v=aB1cD2eF3_4';
  const dialog = await openLinkDialog(page);
  await dialog.getByRole('textbox', { name: 'Video URL' }).fill(youtubeUrl);
  await dialog.getByRole('button', { name: 'Add YouTube reference', exact: true }).click();
  await expect(dialog.getByLabel('Rally start', { exact: true })).toBeHidden();
  await dialog.getByText('Development annotations', { exact: true }).click();
  const rally = dialog.getByRole('region', { name: 'Manual rally analysis', exact: true });
  const start = rally.getByLabel('Rally start', { exact: true });
  await start.fill('1:30.5');
  await rally.getByLabel('Rally end', { exact: true }).fill('1:35.75');
  await rally.getByRole('button', { name: 'Set rally bounds', exact: true }).click();
  await expect(rally).toContainText('0:05.25');
  const stroke = rally.getByLabel('Stroke timestamp', { exact: true });
  for (const stamp of ['1:32.125', '1:34']) {
    await stroke.fill(stamp);
    await rally.getByRole('button', { name: 'Mark stroke', exact: true }).click();
    await expect(rally.getByRole('button', { name: `Remove stroke at ${stamp}`, exact: true })).toBeVisible();
  }
  await expect(rally).toContainText(/Strokes\s*2/);
  await start.fill('1:33');
  await rally.getByRole('button', { name: 'Set rally bounds', exact: true }).click();
  await expect(rally.getByRole('alert')).toBeVisible();
  await expect(rally).toContainText('0:05.25');
  await rally.getByRole('button', { name: 'Remove stroke at 1:34', exact: true }).click();
  await expect(rally).toContainText(/Strokes\s*1/);

  const attachment = dialog.getByRole('region', { name: 'Frame-by-frame analysis', exact: true });
  const localMp4 = attachment.getByLabel('Local MP4', { exact: true });
  const analyze = attachment.getByRole('button', { name: 'Analyze MP4', exact: true });
  await localMp4.setInputFiles({ name: 'invalid.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid') });
  await analyze.click();
  await expect(dialog.getByRole('alert').filter({ hasText: /MP4|decode/i })).toBeVisible();
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 10));
  await localMp4.setInputFiles(retimed);
  await analyze.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Automatic court analysis', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'YouTube reference', exact: true })).toHaveAttribute('href', youtubeUrl);
  await expect(page.locator('canvas[data-frame-id]')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Replay stats', exact: true }).getByText('Elapsed time', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark near left', exact: true })).toHaveCount(0);
  await openLinkDialog(page);
  await expect(rally).toContainText(/Strokes\s*1/);
});

test('automatically reviews a linked retimed MP4 using video time', async ({ page, baseURL }) => {
  const appOrigin = new URL('/', baseURL).origin;
  const url = `${linkedOrigin}/recording?signature=example`;
  const bytes = await readFile(retimed);
  const hash = createHash('sha256').update(bytes).digest('hex');
  await page.route(url, (route) => route.fulfill({
    body: bytes, contentType: 'video/mp4', headers: { 'access-control-allow-origin': appOrigin },
  }));
  await page.goto('/');
  const dialog = await openLinkDialog(page);
  await dialog.getByRole('textbox', { name: 'Video URL' }).fill(url);
  await expect(dialog.getByLabel('Timing manifest (optional)', { exact: true })).toBeHidden();
  await dialog.getByRole('button', { name: 'Open video link', exact: true }).click();
  const automatic = page.getByRole('region', { name: 'Automatic court analysis', exact: true });
  await expect(page.getByRole('region', { name: 'Frame workspace', exact: true })).toBeFocused();
  await expect(automatic.getByRole('status')).toContainText('Court unavailable');
  await expect(page.getByRole('button', { name: /Review shots|Set rally start|Mark near left|Confirm court/ })).toHaveCount(0);
  const canvas = page.getByTestId('review-frame');
  const firstSample = `${hash}:1:0`;
  await expect(canvas).toHaveAttribute('data-frame-id', firstSample);
  const frameNumber = page.getByRole('spinbutton', { name: 'Frame number', exact: true });
  await frameNumber.fill('10');
  await frameNumber.press('Enter');
  await expect.poll(async () => {
    const id = await canvas.getAttribute('data-frame-id');
    return id?.startsWith(hash) && id !== firstSample;
  }).toBe(true);
  const stats = page.getByRole('region', { name: 'Replay stats', exact: true });
  await expect(stats.locator('div').filter({ hasText: 'Elapsed time' }).getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('signature=example')).toHaveCount(0);
});

test('preserves the active recording on link failure and accepts its matching manifest for a verified link', async ({ page, baseURL }) => {
  const appOrigin = new URL('/', baseURL).origin;
  const manifest = await importFixture(page);
  await goToFrame(page, manifest, 10);
  const canvas = page.getByTestId('review-frame');
  const bytes = await readFile(recording);
  const fileHeaders = { 'access-control-allow-origin': appOrigin };
  await page.route(`${linkedOrigin}/share`, (route) => route.fulfill({
    body: '<title>Share page</title>', contentType: 'text/html', headers: fileHeaders,
  }));
  await page.route(`${linkedOrigin}/expired.mp4`, (route) => route.fulfill({
    status: 403, body: 'expired', headers: fileHeaders,
  }));
  await page.route(`${linkedOrigin}/blocked.mp4`, (route) => route.abort('failed'));
  await page.route(`${linkedOrigin}/fixture.mp4`, (route) => route.fulfill({
    body: bytes, contentType: 'video/mp4', headers: fileHeaders,
  }));
  const dialog = await openLinkDialog(page);
  const url = dialog.getByRole('textbox', { name: 'Video URL' });
  const open = dialog.getByRole('button', { name: 'Open video link', exact: true });
  const alert = dialog.getByRole('alert');
  for (const [path, message] of [
    ['share', /did not return an MP4/i],
    ['expired.mp4', /unavailable/i],
    ['blocked.mp4', /browser could not read/i],
  ] as const) {
    await url.fill(`${linkedOrigin}/${path}`);
    await open.click();
    await expect(alert).toContainText(message);
    await expect(canvas).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 10));
  }

  const slow = `${linkedOrigin}/slow.mp4`;
  let releaseDownload!: () => void;
  const stalled = new Promise<void>((resolve) => { releaseDownload = resolve; });
  await page.route(slow, async (route) => {
    await stalled;
    await route.fulfill({ body: bytes, contentType: 'video/mp4', headers: fileHeaders }).catch(() => undefined);
  });
  try {
    await url.fill(slow);
    const request = page.waitForRequest(slow);
    await open.click();
    await request;
    await dialog.getByRole('button', { name: 'Cancel import', exact: true }).click();
    await expect(open).toBeEnabled();
    await expect(canvas).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 10));
  } finally {
    releaseDownload();
  }

  await url.fill(`${linkedOrigin}/fixture.mp4`);
  await dialog.getByLabel('Timing manifest (optional)', { exact: true }).setInputFiles(timing);
  await open.click();
  await expect(dialog).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 1));
  await expect(page.getByRole('heading', { name: 'Calibrate flight plane', exact: true })).toBeVisible();
});

test('shows both recording sources and the rally preview at a phone-sized viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Load local file', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open link', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /demo|camera/i })).toHaveCount(0);
  const preview = page.getByRole('region', { name: 'Rally preview' });
  const courtPhoto = preview.getByRole('img', { name: 'Four badminton players on an indoor doubles court' });
  await expect.poll(() => courtPhoto.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(preview.getByText('Sample data', { exact: true })).toBeVisible();
  await expect(preview.getByText('163 km/h', { exact: true })).toBeVisible();
  const imageBottom = await courtPhoto.evaluate((image) => image.getBoundingClientRect().bottom);
  for (const name of ['Distance covered', 'Court map']) {
    const panel = preview.getByRole('region', { name });
    await expect(panel).toBeVisible();
    expect(await panel.evaluate((section) => section.getBoundingClientRect().top)).toBeGreaterThanOrEqual(imageBottom);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const manifest = await openFixture(page);
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 1));
  await expect(preview).toHaveCount(0);
  await expect(page.getByText('163 km/h', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Shots reviewed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Rally analysis', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Rally analysis', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Mark near left', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Place mark', exact: true })).toBeVisible();
  const rallyMetrics = page.getByLabel('Rally metrics', { exact: true });
  const frameTop = await page.getByTestId('review-frame').evaluate((canvas) => canvas.getBoundingClientRect().top);
  expect(await rallyMetrics.evaluate((metrics) => metrics.getBoundingClientRect().bottom)).toBeLessThanOrEqual(frameTop);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('returns to the homepage from the SmartSmash header', async ({ page }) => {
  await importFixture(page);
  const homeLink = page.getByRole('link', { name: 'SmartSmash', exact: true });
  const homeHeading = page.getByRole('heading', { name: 'Analyze your badminton video', exact: true });
  await homeLink.locator('.brand-mark').click();
  await expect(homeHeading).toBeVisible();
  await expect(page.getByTestId('review-frame')).toHaveCount(0);
  await expect(page.getByLabel('Local MP4', { exact: true })).toHaveValue('');

  await page.goto('/index.html?preview=android');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(retimed);
  await expect(page.getByTestId('review-frame')).toBeVisible();
  await page.getByRole('button', { name: 'Clear session', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(homeLink).toBeFocused();
  await expect(homeLink).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(homeHeading).toBeVisible();
  await expect(page).toHaveURL('/index.html?preview=android');
  await expect(page.getByRole('button', { name: 'Open link', exact: true })).toHaveCount(0);
});

test('reviews a local synthetic fixture in offline Android preview mode', async ({ page }) => {
  await page.goto('/?preview=android');
  const manifest = await openFixture(page);
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 1));
  await calibrateFixture(page, manifest);
  await markShot(page, manifest, fixture.shots[0], true);
  await finalize(page);
  await expect(page.getByText('252 km/h', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Only one shot measurable', { exact: true })).toBeVisible();
});

test('rejects invalid capture fixtures and keeps the review on localhost', async ({ page }) => {
  const remoteRequests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).hostname !== '127.0.0.1') {
      remoteRequests.push(request.url());
    }
  });
  await page.goto('/');
  const local = page.getByRole('button', { name: 'Load local file', exact: true });
  const badMp4 = { name: 'unreadable.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid MP4') };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const chooser = page.waitForEvent('filechooser');
    await local.click();
    await (await chooser).setFiles(badMp4);
    await expect(page.getByRole('alert')).toContainText('Recording could not be decoded');
    await expect(local).toBeEnabled();
  }
  await page.getByText('Synthetic measurement tools', { exact: true }).click();
  const source = page.getByLabel('Recording', { exact: true });
  const manifest = page.getByLabel('Timing manifest', { exact: true });
  const open = page.getByRole('button', { name: 'Open recording', exact: true });
  await source.setInputFiles(retimed);
  await manifest.setInputFiles(timing);
  await open.click();
  await expect(page.getByRole('alert')).toContainText(/match|original|source/i);

  const originalManifest = await readManifest();
  const badContainer = Buffer.alloc(originalManifest.sourceByteLength);
  const invalidManifest = {
    ...originalManifest,
    captureMap: {
      ...originalManifest.captureMap,
      clip: {
        ...originalManifest.captureMap.clip,
        sourceSha256: createHash('sha256').update(badContainer).digest('hex'),
      },
    },
  };
  await source.setInputFiles({ name: 'unreadable.mp4', mimeType: 'video/mp4', buffer: badContainer });
  await manifest.setInputFiles({
    name: 'unreadable.timing.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalidManifest)),
  });
  await open.click();
  await expect(page.getByRole('alert')).toContainText(/decoder|decode/i);
  await source.setInputFiles(recording);
  await manifest.setInputFiles(timing);
  await open.click();
  await expect(page.getByText('Synthetic practice fixture', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Local MP4', { exact: true })).toHaveValue('');
  await expect(page.getByTestId('review-frame')).toHaveCount(0);
  expect(remoteRequests).toEqual([]);
});

test('reviews a rally with a court-scaled track and a linked smash measurement', async ({ page }) => {
  const manifest = await importFixture(page);
  await calibrateFixture(page, manifest);
  await markShot(page, manifest, fixture.shots[0]);

  await page.getByRole('button', { name: 'Rally analysis', exact: true }).click();
  await goToFrame(page, manifest, 1);
  await page.getByRole('button', { name: 'Set rally start', exact: true }).click();
  await goToFrame(page, manifest, 41);
  await page.getByRole('button', { name: 'Set rally end', exact: true }).click();
  await goToFrame(page, manifest, 1);
  const courtCorners = ['Mark near left', 'Mark near right', 'Mark far right', 'Mark far left'];
  for (const [index, corner] of courtCorners.entries()) {
    await placeSlot(page, corner, fixture.target.corners[index]);
  }
  await page.getByRole('button', { name: 'Confirm court', exact: true }).click();

  await page.getByRole('textbox', { name: 'Player 1 name', exact: true }).fill('An');
  await placeSlot(page, 'Mark player 1 position', [180, 220]);
  await goToFrame(page, manifest, 41);
  await placeSlot(page, 'Mark player 1 position', [391.2, 220]);

  await goToFrame(page, manifest, 18);
  const metrics = page.getByLabel('Rally metrics', { exact: true });
  await page.getByRole('button', { name: 'Mark stroke', exact: true }).click();
  await expect(metrics.getByText('252 km/h', { exact: true })).toBeVisible();
  await goToFrame(page, manifest, 35);
  await page.getByRole('button', { name: 'Mark stroke', exact: true }).click();
  await expect(metrics.getByText('252 km/h', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove stroke at this frame', exact: true }).click();
  await expect(metrics.getByText('252 km/h', { exact: true })).toBeVisible();

  await goToFrame(page, manifest, 21);
  const distances = page.getByRole('region', { name: 'Player distances', exact: true });
  await expect(distances).toContainText('An');
  await expect(distances).toContainText('1.2 m');
  await expect(page.getByRole('region', { name: 'Court map', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mark player 1 occluded', exact: true }).click();
  await expect(distances).not.toContainText('1.2 m');
  await page.getByRole('button', { name: 'Remove player 1 mark', exact: true }).click();
  await expect(distances).toContainText('1.2 m');

  await page.getByRole('button', { name: 'Play rally', exact: true }).click();
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 41));
  await expect(distances).toContainText('2.4 m');
  await page.getByRole('button', { name: 'Review shots', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review shots', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Rally analysis', exact: true }).click();
  await expect(distances).toContainText('2.4 m');
  await page.getByRole('button', { name: 'Clear session', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Rally preview', exact: true })).toBeVisible();
});

test('measures a winner on decoded frames and counts skipped shots', async ({ page }) => {
  const manifest = await importFixture(page, true);
  await calibrateFixture(page, manifest);
  await markShot(page, manifest, fixture.shots[0], true);
  await beginShot(page, manifest, fixture.shots[3]);
  await expect(page.getByRole('button', { name: 'Finish review', exact: true })).toBeDisabled();
  await bracketShot(page, manifest, 1, 96);
  await page.getByLabel('Skip reason (optional)', { exact: true }).fill('Cork leaves the calibrated plane');
  await page.getByRole('button', { name: 'Skip shot', exact: true }).click();
  await markShot(page, manifest, fixture.shots[1]);
  await finalize(page);
  await expect(page.getByRole('heading', { name: 'Fastest measured smash', exact: true })).toBeFocused();
  await expect(page.getByText('Average speed 15–45 ms after impact', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('252 km/h', { exact: true }).first()).toBeVisible();
  const frameWorkspace = page.getByRole('region', { name: 'Frame workspace' });
  await expect(frameWorkspace.getByText('Average smash speed', { exact: true })).toBeVisible();
  await expect(frameWorkspace.getByText('252 km/h', { exact: true })).toBeVisible();
  await expect(page.getByText('2 of 3 reviewed shots measurable', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Estimated in the calibrated flight plane', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Frame number', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Play replay', exact: true }).click();
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', sourceFrameId(manifest, 27));
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export review', exact: true }).click();
  const download = await downloadEvent;
  const audit = await readFile(await download.path(), 'utf8');
  expect(audit).toContain(manifest.captureMap.clip.sourceSha256);
  expect(audit).toContain(sourceFrameId(manifest, 27));
  expect(audit).not.toContain('synthetic-smashes.mp4');
  expect(audit).not.toMatch(/private-(top-level|map|clip|frame)/);
  await page.getByRole('button', { name: 'Edit shot review', exact: true }).click();
  await page.getByRole('button', { name: 'Shot 1', exact: true }).click();
  await goToFrame(page, manifest, 21);
  await placeSlot(page, 'Mark cork', [309, fixture.cork.y]);
  await expect(page.getByRole('button', { name: 'Finish review', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Evaluate shot', exact: true }).click();
  await finalize(page);
  await expect(page.getByText('252 km/h', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit shot review', exact: true }).click();
  await page.getByRole('button', { name: 'Edit calibration', exact: true }).click();
  const width = page.getByLabel('Target width (m)', { exact: true });
  await width.fill('6');
  await page.getByRole('button', { name: 'Confirm calibration', exact: true }).click();
  await expect(page.getByText(/independent length must agree/i).first()).toBeVisible();
  await width.fill(String(fixture.target.widthM));
  await page.getByRole('button', { name: 'Confirm calibration', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish review', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Shot 2', exact: true }).click();
  await expect(page.getByLabel('Skip reason (optional)', { exact: true })).toHaveValue('Cork leaves the calibrated plane');
  await page.getByRole('button', { name: 'Clear session', exact: true }).click();
  await expect(page.getByTestId('review-frame')).toHaveCount(0);
});

test('counts two skipped drafts with the same defensible strike bracket once', async ({ page }) => {
  const manifest = await importFixture(page);
  await calibrateFixture(page, manifest);
  const first = fixture.shots[0];
  await beginShot(page, manifest, first);
  await beginShot(page, manifest, { ...first, before: first.before + 1 });
  await bracketShot(page, manifest, first.before, first.before + 1);
  await page.getByRole('button', { name: 'Skip shot', exact: true }).click();
  await page.getByRole('button', { name: 'Shot 1', exact: true }).click();
  await bracketShot(page, manifest, first.before, first.before + 1);
  await page.getByRole('button', { name: 'Skip shot', exact: true }).click();
  await expect(page.getByText(/this strike is also listed/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish review', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Remove shot', exact: true }).click();
  await finalize(page);
  await expect(page.getByText('0 of 1 reviewed shots measurable', { exact: true }).first()).toBeVisible();
});

test('distinguishes sole, close and no measurable outcomes', async ({ page }) => {
  const manifest = await importFixture(page);
  await calibrateFixture(page, manifest);
  await beginShot(page, manifest, fixture.shots[3]);
  await page.getByRole('button', { name: 'Skip shot', exact: true }).click();
  await finalize(page);
  await expect(page.getByText('No measurable smash', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('0 of 1 reviewed shots measurable', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit shot review', exact: true }).click();
  await markShot(page, manifest, fixture.shots[0]);
  await finalize(page);
  await expect(page.getByText('Only one shot measurable', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('1 of 2 reviewed shots measurable', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit shot review', exact: true }).click();
  await markShot(page, manifest, fixture.shots[2]);
  await finalize(page);
  await expect(page.getByText('Too close to distinguish', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('2 of 3 reviewed shots measurable', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/example replay/i).first()).toBeVisible();
});
