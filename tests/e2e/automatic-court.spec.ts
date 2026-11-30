import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const recordingWithoutCourt = fileURLToPath(new URL('../../.tmp/browser-fixtures/unverified-retimed.mp4', import.meta.url));
const fragmentedRecording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));

test('shows replay stats on a phone after opening a local MP4 without a detectable court', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');
  await expect(page.getByLabel('Timing manifest', { exact: true })).toBeHidden();
  await page.getByLabel('Recording', { exact: true }).setInputFiles(recordingWithoutCourt);
  await page.getByRole('button', { name: 'Open recording', exact: true }).click();

  const title = 'Automatic court analysis';
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeFocused();
  await expect(page.getByRole('region', { name: title }).getByRole('status')).toContainText('Court unavailable', { timeout: 20_000 });
  await expect(page.getByRole('img', { name: 'Detected badminton court' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /calibration|mark near left/i })).toHaveCount(0);
  const stats = page.getByRole('region', { name: 'Replay stats', exact: true });
  await expect(stats.getByText('Elapsed time', { exact: true })).toBeVisible();
  await expect(stats.getByText('00:00.0', { exact: true })).toBeVisible();
  for (const label of ['Shots played', 'Shuttle speed']) {
    const metric = stats.locator('div').filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric.getByText('Unavailable', { exact: true })).toBeVisible();
  }
  await expect(stats).toHaveAccessibleDescription(/Automatic shot counting.*cannot yet verify capture timing and flight geometry/);
  await expect(page.getByText('Video time', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Automatic shot counting is still in development.', { exact: false })).toBeVisible();
  for (const zoom of ['100', '200']) {
    await page.getByLabel('Zoom', { exact: true }).selectOption(zoom);
    await expect(stats).toHaveCSS('pointer-events', 'none');
    const fitsOverVideo = await stats.evaluate((panel) => {
      const viewport = panel.previousElementSibling!.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const fitsCells = [...panel.querySelectorAll('dd')].every((value) => value.scrollWidth <= value.clientWidth);
      return fitsCells && bounds.left >= viewport.left && bounds.right <= viewport.right
        && bounds.top >= viewport.top && bounds.bottom < viewport.bottom;
    });
    expect(fitsOverVideo).toBe(true);
  }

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
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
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
  const stats = page.getByRole('region', { name: 'Replay stats', exact: true });
  await expect(stats.getByText('00:01.9', { exact: true })).toBeVisible();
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
  const stats = page.getByRole('region', { name: 'Replay stats', exact: true });
  await expect(stats.getByText('00:00.5', { exact: true })).toBeVisible();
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
    const stage = element.closest('.frame-image')!;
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
  await expect(stats.getByText(/^00:0(?:0\.[6-9]|1\.\d)$/)).toBeVisible();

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
