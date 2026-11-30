import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator } from '@playwright/test';

const recordingWithoutCourt = fileURLToPath(new URL('../../.tmp/browser-fixtures/unverified-retimed.mp4', import.meta.url));
const fragmentedRecording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));

function makeSizeFixture(recording: string, width: number, height: number) {
  mkdirSync(dirname(recording), { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=navy:size=${width}x${height}:rate=30:duration=2`,
    '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', recording,
  ], { windowsHide: true });
}

async function expectFullFrame(media: Locator, aspectRatio: number) {
  await expect(async () => {
    const layout = await media.evaluate((element) => {
      const viewport = element.closest('.frame-viewport')!;
      const frame = element.getBoundingClientRect();
      const area = viewport.getBoundingClientRect();
      return {
        width: frame.width, height: frame.height,
        leftGap: frame.left - area.left, rightGap: area.right - frame.right,
        topGap: frame.top - area.top, bottomGap: area.bottom - frame.bottom,
        horizontalOverflow: viewport.scrollWidth - viewport.clientWidth,
        verticalOverflow: viewport.scrollHeight - viewport.clientHeight,
      };
    });
    expect(layout.width).toBeGreaterThan(0);
    expect(Math.abs(layout.height - layout.width / aspectRatio)).toBeLessThan(1);
    expect(Math.abs(layout.leftGap - layout.rightGap)).toBeLessThan(1);
    expect(Math.min(layout.leftGap, layout.rightGap, layout.topGap, layout.bottomGap)).toBeGreaterThanOrEqual(-1);
    expect(layout.horizontalOverflow).toBe(0);
    expect(layout.verticalOverflow).toBe(0);
  }).toPass({ timeout: 5000 });
}

test('fits landscape, square, and portrait recordings without scrolling the video area', async ({ page }, testInfo) => {
  for (const [width, height, viewport] of [
    [1280, 720, { width: 1600, height: 730 }],
    [480, 480, { width: 390, height: 640 }],
    [360, 640, { width: 390, height: 640 }],
  ] as const) {
    const recording = testInfo.outputPath(`fit-${width}x${height}.mp4`);
    makeSizeFixture(recording, width, height);

    await page.setViewportSize(viewport);
    await page.goto('/');
    await page.getByLabel('Recording', { exact: true }).setInputFiles(recording);
    await page.getByRole('button', { name: 'Open recording', exact: true }).click();
    const paused = page.getByTestId('review-frame');
    await expect(paused).toHaveAttribute('data-frame-id', /:\d+$/);
    await expectFullFrame(paused, width / height);

    await page.getByRole('button', { name: 'Play recording', exact: true }).click();
    const video = page.getByTestId('recording-video');
    await expect(video).toHaveAttribute('data-frame-id', /:\d+$/);
    await expectFullFrame(video, width / height);
  }
});

test('can retry a failed frame in a very wide recording', async ({ page }, testInfo) => {
  const recording = testInfo.outputPath('very-wide.mp4');
  makeSizeFixture(recording, 1080, 96);
  await page.addInitScript(() => {
    let failRead = true;
    window.addEventListener('resume-frame-reads', () => { failRead = false; }, { once: true });
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, ...options: []) {
      const request = message as { type?: string; id?: number } | null;
      if (failRead && request?.type === 'read') {
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: {
          type: 'failed', id: request.id, issue: { kind: 'decoder', code: 'test-decode', message: 'Test decode failure' },
        } })));
        return;
      }
      return postMessage.call(this, message, ...options);
    };
  });

  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto('/');
  await page.getByLabel('Recording', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Open recording', exact: true }).click();
  const retry = page.getByRole('button', { name: 'Retry frame', exact: true });
  await expect(retry).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('resume-frame-reads')));
  await retry.click();
  const paused = page.getByTestId('review-frame');
  await expect(paused).toHaveAttribute('data-frame-id', /:\d+$/);
  await expectFullFrame(paused, 1080 / 96);
});

test('opens a local MP4 and reports insufficient court evidence automatically', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByLabel('Timing manifest', { exact: true })).toBeHidden();
  await page.getByLabel('Recording', { exact: true }).setInputFiles(recordingWithoutCourt);
  await page.getByRole('button', { name: 'Open recording', exact: true }).click();

  const title = 'Automatic court analysis';
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeFocused();
  await expect(page.getByRole('region', { name: title }).getByRole('status')).toContainText('Court unavailable', { timeout: 20_000 });
  await expect(page.getByRole('img', { name: 'Detected badminton court' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /calibration|mark near left/i })).toHaveCount(0);
  await expect(page.getByText('Video time', { exact: true })).toBeVisible();

  const frame = page.getByTestId('review-frame');
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  const firstFrameId = await frame.getAttribute('data-frame-id');
  await page.getByRole('button', { name: 'Next frame', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Frame number' })).toHaveValue('2');
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  await expect(frame).not.toHaveAttribute('data-frame-id', firstFrameId!);
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause recording', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pause recording', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play recording', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('opens a fragmented local recording and seeks to its final presentation frame', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Recording', { exact: true }).setInputFiles(fragmentedRecording);
  await page.getByRole('button', { name: 'Open recording', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Automatic court analysis', exact: true })).toBeVisible();

  const frame = page.getByTestId('review-frame');
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  const firstFrameId = await frame.getAttribute('data-frame-id');
  const number = page.getByRole('spinbutton', { name: 'Frame number' });
  await expect(number).toHaveAttribute('max', '60');
  await number.fill('60');
  await number.press('Enter');
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  await expect(frame).not.toHaveAttribute('data-frame-id', firstFrameId!);
  await expect(page.getByText('0:01.967', { exact: true })).toBeVisible();
});

test('plays a fragmented recording continuously at its native rate and returns to frame stepping', async ({ page }) => {
  await page.addInitScript(() => {
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, ...options: []) {
      if ((message as { type?: string } | null)?.type === 'read') document.documentElement.dataset.frameRead = '';
      return postMessage.call(this, message, ...options);
    };
  });
  await page.goto('/');
  await page.getByLabel('Recording', { exact: true }).setInputFiles(fragmentedRecording);
  await page.getByRole('button', { name: 'Open recording', exact: true }).click();
  // Let the court sampler finish before counting paused viewer reads.
  await expect(page.getByText('Court unavailable', { exact: true })).toBeVisible({ timeout: 30_000 });

  const frame = page.getByTestId('review-frame');
  const video = page.getByTestId('recording-video');
  const number = page.getByRole('spinbutton', { name: 'Frame number' });
  await number.fill('16');
  await number.press('Enter');
  await expect(page.getByText('0:00.5', { exact: true })).toBeVisible();
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  await page.evaluate(() => { delete document.documentElement.dataset.frameRead; });
  await video.evaluate((element: HTMLVideoElement) => {
    element.addEventListener('seeking', () => { element.dataset.seekTime = String(element.currentTime); }, { once: true });
  });
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await expect(video).toHaveAttribute('data-frame-id', /:\d+$/);
  expect(Number(await video.getAttribute('data-seek-time'))).toBeCloseTo(0.566667, 4);

  const playback = await video.evaluate(async (element: HTMLVideoElement) => {
    const first = element.currentTime;
    const start = performance.now();
    const stage = element.closest('.frame-stage')!;
    let decodedBlanket = Boolean(stage.querySelector('.frame-wait'));
    const observer = new MutationObserver(() => { decodedBlanket ||= Boolean(stage.querySelector('.frame-wait')); });
    observer.observe(stage, { childList: true, subtree: true });
    const timestamps: number[] = [];
    await new Promise<void>((resolve) => {
      const collect: VideoFrameRequestCallback = (_, { mediaTime }) => {
        timestamps.push(mediaTime);
        callback = element.requestVideoFrameCallback(collect);
      };
      let callback = element.requestVideoFrameCallback(collect);
      setTimeout(() => { element.cancelVideoFrameCallback(callback); resolve(); }, 400);
    });
    observer.disconnect();
    return {
      first, speed: (element.currentTime - first) / ((performance.now() - start) / 1000), decodedBlanket,
      firstPts: timestamps[0], frameCount: timestamps.length, read: document.documentElement.hasAttribute('data-frame-read'),
    };
  });
  expect(playback.first).toBeGreaterThanOrEqual(0.566);
  expect(playback.firstPts).toBeGreaterThanOrEqual(0.566);
  expect(playback.frameCount).toBeGreaterThan(4);
  expect(playback.speed).toBeGreaterThan(0.75);
  expect(playback.speed).toBeLessThan(1.25);
  expect(playback.decodedBlanket).toBe(false);
  expect(playback.read).toBe(false);

  await page.getByRole('button', { name: 'Pause recording', exact: true }).click();
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  const paused = Number(await number.inputValue());
  expect(paused).toBeGreaterThan(16);
  await page.getByRole('button', { name: 'Previous frame', exact: true }).click();
  await expect(number).toHaveValue(String(paused - 1));
  await page.getByRole('button', { name: 'Play recording', exact: true }).click();
  await expect(number).toHaveValue('60');
  await expect(page.getByRole('button', { name: 'Play recording', exact: true })).toBeVisible();
});
