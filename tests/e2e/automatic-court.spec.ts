import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const recordingWithoutCourt = fileURLToPath(new URL('../../.tmp/browser-fixtures/unverified-retimed.mp4', import.meta.url));
const fragmentedRecording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));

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
