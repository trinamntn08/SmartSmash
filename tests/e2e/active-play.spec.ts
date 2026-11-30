import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ActivePlayAnalysis, RallyBoundary } from '../../src/rally/active-play';
import type { ContactAnalysis, ContactEvent, ReplaySpeedIndex } from '../../src/rally/replay-measurements';

test('uses the displayed frame for progressive active play, shots and measured smash speed', async ({ page }, testInfo) => {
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
  function contact(timeUs: number, kind: ContactEvent['kind']): ContactEvent {
    return {
      timeUs, earliestUs: timeUs - 80_000, latestUs: timeUs,
      frameId: `${sourceSha256}:1:${timeUs / 100_000}`, kind,
      side: kind === 'serve' ? 'near' : 'far', confidence: 'high', evidence: ['Shuttle and racket contact'],
    };
  }

  const initialContacts: ContactAnalysis = {
    qualification: 'qualified', complete: false, partialFromUs: null, reviewedThroughUs: 3_800_000,
    events: [contact(500_000, 'serve'), contact(1_100_000, 'return'), contact(2_500_000, 'serve'), contact(3_100_000, 'return')],
  };
  const initial: ActivePlayAnalysis = {
    contacts: initialContacts,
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
    contacts: { ...initialContacts, complete: true, reviewedThroughUs: 7_900_000, partialFromUs: 5_200_000,
      events: [...initialContacts.events, contact(4_800_000, 'serve')] },
    gaps: [{ startUs: 5_200_000, endUs: 6_200_000, reason: 'Camera cut or court reframing' }],
    intervals: [...initial.intervals, {
      start: boundary(4_800_000, 'medium', ['Serve contact']),
      end: boundary(5_200_000, 'missing', ['Last supported shuttle flight before a cut']),
      durationSeconds: 0.4, realDurationSeconds: 0.4, completeness: 'partial', gaps: [],
    }],
  };

  const contentType = 'text/javascript';
  const speedIndex: ReplaySpeedIndex = {
    status: 'ready', windows: [{ startUs: 545_000, endUs: 1_100_000, kmh: 164.4 }],
  };
  await page.route('**/src/rally/replay-measurements.ts*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('original')) return route.continue();
    url.searchParams.set('original', 'true');
    return route.fulfill({ contentType,
      body: `export * from ${JSON.stringify(url.pathname + url.search)};
        export function recordingSpeedIndex() { return ${JSON.stringify(speedIndex)}; }`,
    });
  });
  await page.addInitScript(() => {
    const postMessage = Worker.prototype.postMessage;
    let holding = false;
    let pending: (() => void) | undefined;
    window.addEventListener('hold-measurement-frame', () => { holding = true; });
    window.addEventListener('release-measurement-frame', () => {
      holding = false;
      pending?.();
      pending = undefined;
    });
    Worker.prototype.postMessage = function (message: unknown, ...options: []) {
      if (holding && (message as { type?: string } | null)?.type === 'read') {
        pending = () => postMessage.call(this, message, ...options);
        return;
      }
      return postMessage.call(this, message, ...options);
    };
  });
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
    const metric = (label: string) => stats.locator('div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
    const elapsed = metric('Elapsed time');
    const shots = metric('Shots played');
    const speed = metric('Average smash speed');
    const frame = page.getByRole('spinbutton', { name: 'Frame number', exact: true });
    const play = page.getByRole('button', { name: 'Play', exact: true });
    const slider = page.getByRole('slider', { name: 'Scrub recording' });
    async function seek(position: number) {
      await frame.fill(String(position));
      await frame.press('Enter');
      await expect(page.getByText(`${position} / 80`, { exact: true })).toBeVisible();
    }

    await expect(elapsed).toHaveText('00:00.0');
    await expect(shots).toHaveText('0');
    await expect(speed).toHaveText('—');
    await expect(page.getByRole('button', { name: 'Export analyzed rally intervals' })).toBeVisible();
    await seek(6);
    await expect(elapsed).toHaveText('00:00.0');
    await expect(shots).toHaveText('1');
    await expect(speed).toHaveText('—');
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
    await expect(speed).toHaveText('164 km/h');
    await expect(stats).toHaveAccessibleDescription(/from 15 to 45 ms after contact/);
    await slider.press('ArrowRight');
    await expect(frame).toHaveValue('10');
    await expect(elapsed).toHaveText('00:00.4');
    await expect(speed).toHaveText('164 km/h');
    await page.evaluate(() => window.dispatchEvent(new Event('hold-measurement-frame')));
    await frame.fill('17');
    await frame.press('Enter');
    await expect(elapsed).toHaveText('Seeking…');
    await expect(speed).toHaveText('—');
    await page.evaluate(() => window.dispatchEvent(new Event('release-measurement-frame')));
    await expect(page.getByText('17 / 80', { exact: true })).toBeVisible();
    await expect(elapsed).toHaveText('00:01.0');
    await expect(shots).toHaveText('2');
    await expect(speed).toHaveText('—');
    await play.click();
    await expect(page.getByText(/^(?:1[89]|2[0-4]) \/ 80$/)).toBeVisible();
    await expect(elapsed).toHaveText('00:01.0');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await seek(24);
    await expect(elapsed).toHaveText('00:01.0');
    await expect(shots).toHaveText('2');
    await seek(32);
    await expect(elapsed).toHaveText('00:01.6');
    await expect(shots).toHaveText('4');

    await seek(69);
    await expect(elapsed).toHaveText('Analyzing…');
    await expect(shots).toHaveText('Analyzing…');
    finishAnalysis();
    await expect(elapsed).toHaveText('~00:02.3');
    await expect(shots).toHaveText('5 partial');
    await expect(stats).toHaveAccessibleDescription(/Gaps may contain additional play.*Gaps may contain more/);
    await seek(60);
    await expect(elapsed).toHaveText('~00:02.3');
    await seek(51);
    await expect(elapsed).toHaveText('00:02.1');
    await expect(shots).toHaveText('5');
    await seek(9);
    await expect(speed).toHaveText('164 km/h');

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export rally intervals', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('smartsmash-rally-intervals.json');
    expect(JSON.parse(await readFile(await download.path(), 'utf8'))).toEqual({
      ...final, kind: 'smartsmash-rally-intervals', source: { sourceSha256, trackId: 1, name: 'active-play.mp4', byteLength: bytes.length },
    });
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event('release-measurement-frame'))).catch(() => {});
    finishAnalysis();
  }
});
