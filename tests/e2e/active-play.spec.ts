import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ActivePlayAnalysis, RallyBoundary } from '../../src/rally/active-play';

test('uses the displayed replay frame and progressive rally coverage for elapsed time', async ({ page }, testInfo) => {
  const recording = testInfo.outputPath('active-play.mp4');
  mkdirSync(dirname(recording), { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=8',
    '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', recording,
  ], { windowsHide: true });

  const bytes = await readFile(recording);
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  const boundary = (timeUs: number, confidence: RallyBoundary['confidence'], evidence: string[]): RallyBoundary => ({
    timeUs, frameId: `${sourceSha256}:1:${timeUs / 100_000}`, confidence, evidence,
  });
  const initial: ActivePlayAnalysis = {
    schemaVersion: 1, complete: false, reviewedThroughUs: 3_800_000, timeBasis: 'presentation-assumed-real-time', gaps: [],
    intervals: [
      { start: boundary(500_000, 'medium', ['Serve contact']), end: boundary(1_500_000, 'medium', ['Shuttle landing']),
        durationSeconds: 1, realDurationSeconds: 1, completeness: 'complete', gaps: [] },
      { start: boundary(2_500_000, 'medium', ['Serve contact']), end: boundary(3_400_000, 'medium', ['Shuttle landing']),
        durationSeconds: 0.9, realDurationSeconds: 0.9, completeness: 'complete', gaps: [] },
    ],
  };
  const final: ActivePlayAnalysis = {
    ...initial, complete: true, reviewedThroughUs: 7_900_000,
    gaps: [{ startUs: 5_200_000, endUs: 6_200_000, reason: 'Camera cut or court reframing' }],
    intervals: [...initial.intervals, {
      start: boundary(4_800_000, 'medium', ['Serve contact']),
      end: boundary(5_200_000, 'missing', ['Last supported shuttle flight before a cut']),
      durationSeconds: 0.4, realDurationSeconds: 0.4, completeness: 'partial', gaps: [],
    }],
  };

  const contentType = 'text/javascript';
  const corners = [{ x: 40, y: 165 }, { x: 280, y: 165 }, { x: 232, y: 80 }, { x: 88, y: 80 }];
  const probes = [{ x: 80, y: 110, side: 1 }];
  const alignment = { width: 320, height: 180, along: probes, across: probes };
  await page.route('**/src/rally/court.worker.ts*', (route) => route.fulfill({
    contentType,
    body: `self.onmessage = () => self.postMessage(${JSON.stringify({ status: 'detected', corners, lines: [], alignment })});`,
  }));
  await page.route('**/src/rally/players.worker.ts*', (route) => route.fulfill({
    contentType,
    body: 'self.onmessage = () => self.postMessage({ type: "result", result: { status: "unavailable", reason: "insufficient-evidence" } });',
  }));
  let finishAnalysis!: () => void;
  const analysisGate = new Promise<void>((resolve) => { finishAnalysis = resolve; });
  await page.route('**/finish-rally-analysis', async (route) => {
    await analysisGate;
    await route.fulfill({ status: 200, body: 'ok' });
  });
  await page.route('**/src/rally/active-play.worker.ts*', (route) => route.fulfill({
    contentType,
    body: `self.onmessage = async () => {
      self.postMessage(${JSON.stringify({ type: 'snapshot', analysis: initial })});
      await fetch('/finish-rally-analysis');
      self.postMessage(${JSON.stringify({ type: 'snapshot', analysis: final })});
    };`,
  }));

  try {
    await page.goto('/');
    await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
    const stats = page.getByRole('region', { name: 'Replay stats', exact: true });
    const elapsed = stats.locator('div').filter({ has: page.getByText('Elapsed time', { exact: true }) }).locator('dd');
    const frame = page.getByRole('spinbutton', { name: 'Frame number', exact: true });
    const play = page.getByRole('button', { name: 'Play', exact: true });
    const slider = page.getByRole('slider', { name: 'Scrub recording' });
    async function seek(position: number) {
      await frame.fill(String(position));
      await frame.press('Enter');
      await expect(page.getByText(`${position} / 80`, { exact: true })).toBeVisible();
    }

    await expect(elapsed).toHaveText('00:00.0');
    await expect(page.getByRole('button', { name: 'Export analyzed rally intervals' })).toBeVisible();
    await seek(6);
    await expect(elapsed).toHaveText('00:00.0');
    await play.click();
    await expect(elapsed).toHaveText(/^00:00\.[2-9]$/);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(play).toBeEnabled();
    const pausedFrame = await frame.inputValue();
    const pausedClock = await elapsed.textContent();
    const stillPaused = await page.getByTestId('recording-video').evaluate(async (video: HTMLVideoElement) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return video.paused;
    });
    expect(stillPaused).toBe(true);
    await expect(frame).toHaveValue(pausedFrame);
    await expect(elapsed).toHaveText(pausedClock!);

    await seek(9);
    await expect(elapsed).toHaveText('00:00.3');
    await slider.press('ArrowRight');
    await expect(frame).toHaveValue('10');
    await expect(elapsed).toHaveText('00:00.4');
    await seek(17);
    await expect(elapsed).toHaveText('00:01.0');
    await play.click();
    await expect(page.getByText(/^(?:1[89]|2[0-4]) \/ 80$/)).toBeVisible();
    await expect(elapsed).toHaveText('00:01.0');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await seek(24);
    await expect(elapsed).toHaveText('00:01.0');
    await seek(32);
    await expect(elapsed).toHaveText('00:01.6');

    await seek(69);
    await expect(elapsed).toHaveText('Analyzing…');
    finishAnalysis();
    await expect(elapsed).toHaveText('~00:02.3');
    await expect(stats).toHaveAccessibleDescription(/Gaps may contain additional play/);
    await seek(60);
    await expect(elapsed).toHaveText('~00:02.3');
    await seek(51);
    await expect(elapsed).toHaveText('00:02.1');

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export rally intervals', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('smartsmash-rally-intervals.json');
    expect(JSON.parse(await readFile(await download.path(), 'utf8'))).toEqual({
      ...final, kind: 'smartsmash-rally-intervals', source: { sourceSha256, trackId: 1, name: 'active-play.mp4', byteLength: bytes.length },
    });
  } finally {
    finishAnalysis();
  }
});
