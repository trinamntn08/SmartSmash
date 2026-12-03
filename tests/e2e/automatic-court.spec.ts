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
    await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
    const paused = page.getByTestId('review-frame');
    await expect(paused).toHaveAttribute('data-frame-id', /:\d+$/);
    await expectFullFrame(paused, width / height);

    await page.getByRole('button', { name: 'Play', exact: true }).click();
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
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  const retry = page.getByRole('button', { name: 'Retry frame', exact: true });
  await expect(retry).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('resume-frame-reads')));
  await retry.click();
  const paused = page.getByTestId('review-frame');
  await expect(paused).toHaveAttribute('data-frame-id', /:\d+$/);
  await expectFullFrame(paused, 1080 / 96);
});

test('shows replay stats on a phone after opening a local MP4 without a detectable court', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');
  await expect(page.getByLabel('Timing manifest', { exact: true })).toBeHidden();
  const local = page.getByRole('button', { name: 'Load local file', exact: true });
  const chooser = page.waitForEvent('filechooser');
  await local.press('Enter');
  await (await chooser).setFiles(recordingWithoutCourt);

  const title = 'Automatic court analysis';
  await expect(page.getByRole('region', { name: 'Frame workspace', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Zoom', { exact: true })).toBeFocused();
  await expect(page.getByRole('region', { name: title }).getByRole('status')).toContainText('Court unavailable', { timeout: 20_000 });
  await expect(page.getByRole('img', { name: 'Detected badminton court' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /calibration|mark near left/i })).toHaveCount(0);
  const stats = page.getByRole('region', { name: 'Replay stats', exact: true });
  for (const label of ['Elapsed time', 'Shots played', 'Average smash speed']) {
    const metric = stats.locator('div').filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric.getByText('Unavailable', { exact: true })).toBeVisible();
  }
  await expect(stats).toHaveAccessibleDescription(/Elapsed time requires a reliably identified court.*Counting shots requires a reliably identified court.*verified capture timing/);
  await expect(page.getByText('Video time', { exact: true })).toHaveCount(0);
  await expect(page.getByText('The recording does not provide verified capture timing for shuttle speed.', { exact: false })).toBeVisible();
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
  const viewer = page.getByRole('region', { name: 'Frame workspace' });
  const play = viewer.locator('.frame-navigation').getByRole('button', { name: 'Play', exact: true });
  const slider = viewer.getByRole('slider', { name: 'Scrub recording' });
  await expect(play).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(1);
  await expect(viewer.getByRole('button', { name: /previous frame|next frame/i })).toHaveCount(0);
  await slider.press('ArrowRight');
  await expect(page.getByTestId('recording-video')).toHaveAttribute('data-frame-id', /:\d+$/);
  await viewer.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(play).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('opens a fragmented local recording and seeks to its final presentation frame', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(fragmentedRecording);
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
  await expect(page.getByText('60 / 60', { exact: true })).toBeVisible();
});

test('starts ordinary single-file replay in Android preview mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?preview=android&analysis=flow');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(fragmentedRecording);
  await expect(page.getByRole('heading', { name: 'Automatic court analysis', exact: true })).toBeVisible();
  await expect(page.getByText('Court unavailable', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Analysis workflow', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open link', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Replay stats' })).toBeVisible();

  const frame = page.getByTestId('review-frame');
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  const firstFrameId = await frame.getAttribute('data-frame-id');
  const number = page.getByRole('spinbutton', { name: 'Frame number' });
  await number.fill('60');
  await number.press('Enter');
  await expect(page.getByText('60 / 60', { exact: true })).toBeVisible();
  await expect(frame).not.toHaveAttribute('data-frame-id', firstFrameId!);
});

test('cancels the automatic tracking worker when clearing and reopening a recording', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      readonly tracking: boolean;
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options);
        this.tracking = String(scriptURL).includes('player-tracking.worker');
      }
      terminate() {
        if (this.tracking) document.documentElement.dataset.trackingTerminated = 'true';
        super.terminate();
      }
    };
  });
  const courtWorker = '**/src/analysis/court/court-detection.worker.ts*';
  const corners = [{ x: 150, y: 318 }, { x: 500, y: 318 }, { x: 450, y: 110 }, { x: 190, y: 110 }];
  await page.route(courtWorker, (route) => route.fulfill({ contentType: 'text/javascript',
    body: `self.onmessage = () => self.postMessage(${JSON.stringify({ status: 'detected', corners, lines: [] })});`,
  }));
  await page.route('**/src/analysis/players/player-tracking.worker.ts*', (route) => route.fulfill({ contentType: 'text/javascript',
    body: 'self.onmessage = () => self.postMessage({ type: "progress", fraction: 0.25 });',
  }));
  await page.goto('/');
  const local = page.getByLabel('Local MP4', { exact: true });
  await local.setInputFiles(fragmentedRecording);
  const tracking = page.getByRole('progressbar', { name: 'Player tracking progress' });
  await expect(tracking).toHaveAttribute('value', '0.25');

  await page.getByRole('button', { name: 'Clear session', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-tracking-terminated', 'true');
  await page.unroute(courtWorker);
  await local.setInputFiles(recordingWithoutCourt);
  await expect(page.getByText('Court unavailable', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(tracking).toHaveCount(0);
});

test('keeps the displayed picture and analysis in place during paused frame requests', async ({ page }) => {
  await page.addInitScript(() => {
    const postMessage = Worker.prototype.postMessage;
    const pending: (() => void)[] = [];
    let holding = false;
    window.addEventListener('hold-viewer-reads', () => { holding = true; });
    window.addEventListener('release-viewer-reads', () => {
      holding = false;
      for (const send of pending.splice(0)) send();
    });
    Worker.prototype.postMessage = function (message: unknown, ...options: []) {
      const request = message as { type?: string; samples?: unknown[]; corners?: unknown[]; startUs?: number } | null;
      const reply = (data: unknown) => queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
      if (request?.samples) {
        const corners = [{ x: 30, y: 150 }, { x: 230, y: 150 }, { x: 180, y: 50 }, { x: 80, y: 50 }];
        reply({ status: 'detected', corners, lines: corners.map((point, index) => [point, corners[(index + 1) % corners.length]]) });
        return;
      }
      if (request?.corners && request.startUs !== undefined) {
        const from = { x: 1, y: 2 };
        const to = { x: 4, y: 3 };
        const firstHead = { x: 43, y: 24 };
        reply({ type: 'result', result: { status: 'tracked', startUs: 0, endUs: 2_000_000,
          tracks: { toSource: [40, 0, 0, 0, 30, 0, 0, 0, 1], tracks: [{ id: '1', name: 'Player 1',
            marks: [{ time: 0, pointM: from, pointPx: { x: 40, y: 60 }, headPx: firstHead }],
            edges: [{ fromTime: 0, toTime: 2_000_000, from, to, heads: [firstHead, { x: 171, y: 22 }],
              distanceM: Math.hypot(3, 1), earlierDistanceM: 0, earlierTimeUs: 0 }],
          }] },
        } });
        return;
      }
      if (holding && request?.type === 'read') {
        pending.push(() => postMessage.call(this, message, ...options));
        return;
      }
      return postMessage.call(this, message, ...options);
    };
  });
  await page.goto('/');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(fragmentedRecording);
  const frame = page.getByTestId('review-frame');
  const visibleCourt = page.getByRole('region', { name: 'Automatic court analysis' }).getByText('Court detected', { exact: true });
  const outline = page.getByRole('img', { name: 'Detected badminton court', exact: true });
  const analytics = page.getByRole('heading', { name: 'Estimated player distances' });
  const tag = page.locator('.rally-player-pin').getByText('Player 1', { exact: true });
  const map = page.getByRole('img', { name: /Top-down court.*Player 1/ });
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  await expect(visibleCourt).toBeVisible();
  await expect(outline).toBeVisible();
  await expect(outline.locator('.court-interior-lines')).toHaveAttribute('d', /^M30 150 L230 150/);
  await expect(outline.locator('.court-net')).toHaveCount(0);
  await expect(map).toBeVisible();
  await expect(map.locator('.rally-court-net')).toHaveAttribute('d', /^M6\.7 /);
  await expect(analytics).toBeVisible();
  await expect(tag).toBeVisible();
  const firstId = (await frame.getAttribute('data-frame-id'))!;
  const firstTag = (await tag.getAttribute('style'))!;

  const number = page.getByRole('spinbutton', { name: 'Frame number' });
  await number.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const stage = page.locator('.frame-viewport');
  const start = await stage.boundingBox();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-viewer-reads')));
  for (const requested of ['25', '47', '60']) {
    await number.fill(requested);
    await number.press('Enter');
  }
  await expect(number).toHaveValue('60');
  await expect(outline).toBeVisible();
  await expect(frame).toHaveAttribute('data-frame-id', firstId);
  await expect(page.getByText('1 / 60', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Replay stats' }).getByText('Seeking…', { exact: true })).toBeVisible();
  await expect(tag).toHaveAttribute('style', firstTag);
  await expect(map).toBeVisible();
  await expect(analytics).toBeVisible();
  expect(await stage.boundingBox()).toEqual(start);

  await page.evaluate(() => window.dispatchEvent(new Event('release-viewer-reads')));
  await expect(page.getByText('60 / 60', { exact: true })).toBeVisible();
  await expect(frame).not.toHaveAttribute('data-frame-id', firstId);
  await expect(tag).not.toHaveAttribute('style', firstTag);
  await expect(outline).toBeVisible();
  await expect(map).toBeVisible();
  await expect(analytics).toBeVisible();
});

test('plays a fragmented recording continuously at its native rate and allows precise paused selection', async ({ page }) => {
  await page.addInitScript(() => {
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, ...options: []) {
      if ((message as { type?: string } | null)?.type === 'read') document.documentElement.dataset.frameRead = '';
      return postMessage.call(this, message, ...options);
    };
  });
  await page.goto('/');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(fragmentedRecording);
  // Let the court sampler finish before counting paused viewer reads.
  await expect(page.getByText('Court unavailable', { exact: true })).toBeVisible({ timeout: 30_000 });

  const frame = page.getByTestId('review-frame');
  const video = page.getByTestId('recording-video');
  const number = page.getByRole('spinbutton', { name: 'Frame number' });
  await number.fill('16');
  await number.press('Enter');
  await expect(page.getByText('16 / 60', { exact: true })).toBeVisible();
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  await page.evaluate(() => { delete document.documentElement.dataset.frameRead; });
  await video.evaluate((element: HTMLVideoElement) => {
    element.addEventListener('seeking', () => { element.dataset.seekTime = String(element.currentTime); }, { once: true });
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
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

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  const paused = Number(await number.inputValue());
  expect(paused).toBeGreaterThan(16);
  await number.fill(String(paused - 1));
  await number.press('Enter');
  await expect(page.getByText(`${paused - 1} / 60`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(video).toHaveAttribute('data-frame-id', /:\d+$/);
  await number.fill('12');
  const editingFrame = (await video.getAttribute('data-frame-id'))!;
  await expect(video).not.toHaveAttribute('data-frame-id', editingFrame);
  await expect(number).toHaveValue('12');
  await number.press('Enter');
  await expect(page.getByText('12 / 60', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(number).toHaveValue('60');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('starts playback on a timeline click and continues from the newest position during a drag', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(fragmentedRecording);
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', /:\d+$/);
  const slider = page.getByRole('slider', { name: 'Scrub recording' });
  const video = page.getByTestId('recording-video');
  await video.evaluate((element: HTMLVideoElement) => {
    element.addEventListener('seeking', () => { element.dataset.seekTime = String(element.currentTime); });
  });

  const track = (await slider.boundingBox())!;
  const y = track.y + track.height / 2;
  await page.mouse.click(track.x + track.width * 0.24, y);
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();
  await expect(video).toHaveAttribute('data-frame-id', /:\d+$/);
  expect(Number(await video.getAttribute('data-seek-time'))).toBeCloseTo(0.53, 1);
  const timeSinceSeek = () => video.evaluate((element: HTMLVideoElement) => element.currentTime - Number(element.dataset.seekTime));
  await expect.poll(timeSinceSeek).toBeGreaterThan(0.1);

  await page.mouse.move(track.x + track.width * 0.75, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.1, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await video.getAttribute('data-seek-time'))).toBeLessThan(0.35);
  await expect(pause).toBeVisible();
  await expect.poll(timeSinceSeek).toBeGreaterThan(0.1);
  await expect(page.locator('.frame-stage .frame-wait')).toHaveCount(0);

  await slider.press('End');
  await expect(page.getByText('60 / 60', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('keeps live distances and the court map visible beside the replay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 620 });
  const corners = [{ x: 150, y: 450 }, { x: 650, y: 450 }, { x: 550, y: 170 }, { x: 250, y: 170 }];
  const net = [{ x: 220, y: 270 }, { x: 220, y: 224 }, { x: 580, y: 224 }, { x: 580, y: 270 }];
  const times = [0, 500_000, 1_000_000, 1_500_000, 1_966_667];
  const marks = times.map((time, index) => ({
    time, pointM: { x: 1.5 + index, y: 3 }, pointPx: { x: 300 + 50 * index, y: 375 },
    headPx: index === 3 ? undefined : { x: 307 + 50 * index, y: 260 },
  }));
  const edges = marks.slice(1).map(({ time: toTime, pointM: to, headPx }, index) => ({
    fromTime: marks[index].time, toTime, from: marks[index].pointM, to,
    heads: marks[index].headPx && headPx ? [marks[index].headPx, headPx] : undefined,
    distanceM: 1, earlierDistanceM: index, earlierTimeUs: marks[index].time,
  }));
  const player = { id: '2', name: 'Player 2', marks, edges };
  const previewPlayer = { ...player, marks: marks.slice(0, 3), edges: edges.slice(0, 2) };
  const toSource = [50, 0, 225, 0, 50, 225, 0, 0, 1];
  const preview = { status: 'tracked', startUs: 0, endUs: times[2], tracks: { toSource, tracks: [previewPlayer] } };
  const firstPlayer = { id: '1', name: 'Player 1', marks: [], edges: [] };
  const result = { ...preview, endUs: times[4], tracks: { toSource, tracks: [firstPlayer, player] } };
  const headers = { 'content-type': 'text/javascript' };

  await page.route('**/src/analysis/court/court-detection.worker.ts*', (route) => route.fulfill({
    headers,
    body: "self.onmessage = () => self.postMessage(" + JSON.stringify({ status: 'detected', corners, lines: [], netY: 6.45, net }) + ");",
  }));
  let finishTracking!: () => void;
  const trackingGate = new Promise<void>((resolve) => { finishTracking = resolve; });
  await page.route('**/finish-player-tracking', async (route) => {
    await trackingGate;
    await route.fulfill({ status: 200, body: 'ok' });
  });
  await page.route('**/src/analysis/players/player-tracking.worker.ts*', (route) => route.fulfill({
    headers,
    body: [
      'self.onmessage = async () => {',
      '  self.postMessage(' + JSON.stringify({ type: 'progress', fraction: 0.5, preview }) + ');',
      '  self.postMessage({ type: "progress", fraction: 0.6 });',
      '  await fetch("/finish-player-tracking");',
      '  self.postMessage(' + JSON.stringify({ type: 'result', result }) + ');',
      '};',
    ].join('\n'),
  }));

  try {
    await page.goto('/');
    await page.getByLabel('Local MP4', { exact: true }).setInputFiles(fragmentedRecording);

    const overlay = page.getByRole('img', { name: 'Detected badminton court and net', exact: true });
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('viewBox', '0 0 640 360');
    await expect(overlay.locator('.court-net')).toHaveAttribute('points', '220,270 220,224 580,224 580,270');
    const progress = page.getByRole('progressbar', { name: 'Player tracking progress' });
    const marker = page.locator('.rally-player-pin').filter({ hasText: 'Player 2' });
    await expect(progress).toHaveAttribute('value', '0.6');
    await expect(marker.locator('.player-tag')).toBeVisible();
    const labelPosition = await marker.locator('.player-tag').evaluate((label) => {
      const image = label.closest('.frame-image')!;
      const frame = image.querySelector('canvas')!;
      const bounds = image.getBoundingClientRect();
      const { left, width, bottom } = label.getBoundingClientRect();
      return {
        horizontalError: left + width / 2 - (bounds.left + 307 / frame.width * bounds.width),
        heightAboveHead: bounds.top + 260 / frame.height * bounds.height - bottom,
      };
    });
    expect(Math.abs(labelPosition.horizontalError)).toBeLessThan(1);
    expect(labelPosition.heightAboveHead).toBeGreaterThan(2);
    expect(labelPosition.heightAboveHead).toBeLessThan(8);
    const distances = page.getByRole('region', { name: 'Estimated player distances' });
    const playerDistance = distances.getByRole('listitem').filter({ hasText: 'Player 2' });
    const courtMap = page.getByRole('region', { name: 'Court map' });
    await expect(distances).toBeVisible();
    await expect(distances.getByText('Tracking in progress.', { exact: false })).toBeVisible();
    await expect(playerDistance.getByText('—', { exact: true })).toBeVisible();
    const previewColor = await marker.evaluate((element) => element.style.getPropertyValue('--player-color'));

    const frame = page.getByRole('spinbutton', { name: 'Frame number' });
    await frame.fill('16');
    await frame.press('Enter');
    await expect(playerDistance.getByText('1.0 m', { exact: true })).toBeVisible();
    await expect(playerDistance.getByText('100% video-time coverage')).toBeVisible();
    const mapGraphic = courtMap.getByRole('img', { name: /Positions shown for Player 2/ });
    await expect(mapGraphic).toBeVisible();
    await expect(mapGraphic.locator('.rally-court-lines')).toBeVisible();
    await expect(mapGraphic.locator('.rally-court-net')).toHaveAttribute('d', /^M6\.45 /);
    expect(await mapGraphic.evaluate((map) => {
      const lines = map.querySelector('.rally-court-lines')!;
      const marker = map.querySelector('.rally-court-dot')!;
      return Boolean(lines.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);

    const replay = page.getByRole('region', { name: 'Frame workspace', exact: true });
    const sidebar = page.getByRole('complementary', { name: 'Replay analysis' });
    const status = sidebar.getByRole('region', { name: 'Automatic court analysis' });
    const trackingStatus = sidebar.getByRole('region', { name: 'Near-side player tracking' });
    await expect(sidebar.getByRole('region', { name: 'Estimated player distances' })).toHaveCount(1);
    await expect(sidebar.getByRole('region', { name: 'Court map' })).toHaveCount(1);
    const [desktopReplay, desktopDistance, desktopMap, desktopStatus, desktopTracking] = await Promise.all(
      [replay, distances, courtMap, status, trackingStatus].map((item) => item.boundingBox()),
    );
    expect(desktopDistance!.x).toBeGreaterThanOrEqual(desktopReplay!.x + desktopReplay!.width);
    expect(desktopDistance!.y).toBe(desktopReplay!.y);
    expect(desktopMap!.x).toBe(desktopDistance!.x);
    expect(desktopMap!.y).toBeGreaterThanOrEqual(desktopDistance!.y + desktopDistance!.height);
    expect(desktopStatus!.y).toBeGreaterThanOrEqual(desktopMap!.y + desktopMap!.height);
    expect(desktopTracking!.y).toBeGreaterThanOrEqual(desktopStatus!.y + desktopStatus!.height);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expect(courtMap).toBeInViewport();
    expect(await courtMap.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    })).toBe(true);

    await frame.fill('60');
    await frame.press('Enter');
    await expect(page.getByText('60 / 60', { exact: true })).toBeVisible();
    await expect(marker).toHaveCount(0);
    await expect(overlay).toBeVisible();
    await expect(progress).toBeVisible();
    await expect(distances.getByText('Distance estimates will appear when tracking reaches this frame.')).toBeVisible();
    await expect(playerDistance).toHaveCount(0);
    await expect(courtMap).toHaveCount(0);

    await frame.fill('16');
    await frame.press('Enter');
    await expect(marker.locator('.player-tag')).toBeVisible();
    await expect(playerDistance.getByText('1.0 m', { exact: true })).toBeVisible();

    await frame.fill('60');
    await frame.press('Enter');
    await expect(distances.getByText('Distance estimates will appear when tracking reaches this frame.')).toBeVisible();
    finishTracking();
    await expect(page.getByText('Player tracks ready', { exact: true })).toBeVisible();
    await expect(progress).toHaveCount(0);
    await expect(playerDistance.getByText('4.0 m', { exact: true })).toBeVisible();
    await expect(distances.getByText('Tracking in progress.', { exact: false })).toHaveCount(0);
    expect(await marker.evaluate((element) => element.style.getPropertyValue('--player-color'))).toBe(previewColor);

    await frame.fill('46');
    await frame.press('Enter');
    await expect(page.getByText('46 / 60', { exact: true })).toBeVisible();
    await expect(marker).toHaveCount(0);
    await expect(page.locator('.rally-player-overlay .player-ring')).toHaveCount(1);

    await page.setViewportSize({ width: 390, height: 700 });
    const [mobileReplay, mobileDistance, mobileMap, mobileStatus] = await Promise.all(
      [replay, distances, courtMap, status].map((item) => item.boundingBox()),
    );
    expect(mobileDistance!.x).toBe(mobileReplay!.x);
    expect(mobileDistance!.y).toBeGreaterThanOrEqual(mobileReplay!.y + mobileReplay!.height);
    expect(mobileMap!.y).toBeGreaterThanOrEqual(mobileDistance!.y + mobileDistance!.height);
    expect(mobileStatus!.y).toBeGreaterThanOrEqual(mobileMap!.y + mobileMap!.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    finishTracking();
  }
});
