import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { nearSideFlow, type BadmintonStageHost, type FlowRun, type PlayerDetectionSample } from '../../src/analysis/badminton';

const recording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));

// Pause first before, then after there are enough detections for the real tracker to identify a player.
function progressiveHost(): Partial<BadmintonStageHost> {
  function waitForStep(name: string, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      function release() {
        window.removeEventListener(name, release);
        signal.removeEventListener('abort', release);
        resolve();
      }
      window.addEventListener(name, release);
      signal.addEventListener('abort', release);
    });
  }
  return {
    async fitCourt() {
      return { status: 'detected', corners: [{ x: 65, y: 310 }, { x: 580, y: 310 }, { x: 510, y: 105 }, { x: 145, y: 105 }], lines: [] };
    },
    async prepareFrames(_court, frames, _period, signal, progress, onChunk) {
      const evidence = frames.map(({ id, presentationUs }) => ({
        frameId: id, timeUs: presentationUs, offset: { x: 0, y: 0 }, cutBefore: false,
      }));
      onChunk?.(evidence.slice(0, 2));
      progress(2, evidence.length);
      await waitForStep('extend-alignment', signal);
      signal.throwIfAborted();
      onChunk?.(evidence.slice(2, 8));
      progress(8, evidence.length);
      await waitForStep('finish-alignment', signal);
      signal.throwIfAborted();
      onChunk?.(evidence.slice(8));
      return { status: 'ok', value: evidence };
    },
    async detectPlayersStream(_court, frames, batches, _settings, signal, progress, onChunk) {
      const samples: PlayerDetectionSample[] = [];
      for await (const batch of batches) {
        signal.throwIfAborted();
        const rows = batch.map((row) => ({
          ...row, boxes: [{ x: 160, y: 165, width: 40, height: 110, score: .88, eligible: true }],
          players: [{ groundPx: { x: 180, y: 275 }, headPx: { x: 180, y: 170 }, confidence: .88, shirt: null }],
        }));
        samples.push(...rows);
        onChunk?.(rows);
        progress(samples.length, frames.length);
      }
      return { status: 'ok', value: samples };
    },
  };
}

test.beforeEach(async ({ page }) => {
  await page.route(/\/src\/analysis\/flow\/browser\/services\.ts(?:\?t=\d+)?$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `import { openBrowserStageHost as realHost } from '/src/analysis/flow/browser/services.ts?original';
      export function openBrowserStageHost(media) { return { ...realHost(media), ...(${progressiveHost.toString()})() }; }`,
  }));
  await page.goto('/rd-pipeline.html');
});

test('shows sampled boxes and supported player labels as alignment, detection, tracking and replay overlap', async ({ page }) => {
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  const run = page.getByRole('button', { name: 'Run workflow', exact: true });
  const detector = page.getByRole('button', { name: 'Select Detect players – EfficientDet Lite0 (near-side crop) (people) in run' });
  const alignment = page.getByRole('button', { name: 'Select Align frames – Court offsets and cut detection (alignment) in run' });
  const tracking = page.getByRole('button', { name: 'Select Track players – Near-side identity matching (tracks) in run' });
  const replay = page.getByRole('button', { name: 'Select Render replay – Near-side overlays (replay) in run' });
  const player = page.locator('.rally-player-pin .player-tag').filter({ hasText: 'Player 1' });
  const boxes = page.getByRole('img', { name: '1 person box', exact: true });
  const frame = page.getByTestId('review-frame');
  const panelDisplay = page.getByLabel('Workflow editor display', { exact: true });
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await run.click();
  await detector.press('Enter');
  await expect(boxes).toBeVisible();
  const firstFrameId = (await frame.getAttribute('data-frame-id'))!;
  await expect(boxes).toHaveAttribute('data-frame-id', firstFrameId);
  await expect(detector).toContainText('Running');
  await expect(alignment).toContainText('Running');
  await tracking.press('Enter');
  await expect(page.getByText('Collecting detections to identify near-side players.')).toBeVisible();
  await expect(player).toHaveCount(0);
  await replay.press('Enter');
  await expect(boxes).toBeVisible();
  await expect(player).toHaveCount(0);
  const replayOutput = page.getByRole('region', { name: 'Step inspector' }).locator('.pipeline-port-list')
    .filter({ has: page.getByRole('heading', { name: 'Output', exact: true }) });
  await replayOutput.getByText('Inspect value', { exact: true }).click();
  await expect(replayOutput.locator('pre')).toContainText('"trackedThroughUs": null');
  await page.getByRole('button', { name: 'Next sample', exact: true }).click();
  await expect(frame).not.toHaveAttribute('data-frame-id', firstFrameId);
  await expect(boxes).toHaveAttribute('data-frame-id', (await frame.getAttribute('data-frame-id'))!);
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('2');
  await field.press('Enter');
  await expect(page.getByText('Person boxes are available on detection samples only.')).toBeVisible();
  await expect(boxes).toHaveCount(0);
  await field.fill('12');
  await field.press('Enter');
  await expect(boxes).toHaveCount(0);
  await expect(page.getByText(/^Player detection has reached/)).toBeVisible();
  await field.fill('1');
  await field.press('Enter');
  await page.evaluate(() => window.dispatchEvent(new Event('extend-alignment')));
  await expect(player).toBeVisible();
  await expect(replayOutput.locator('pre')).toContainText(/"trackedThroughUs": [1-9]\d*/);
  for (const step of [alignment, detector, tracking, replay]) await expect(step).toContainText('Running');
  for (const step of [alignment, detector]) {
    await step.press('Enter');
    await expect(boxes).toHaveAttribute('data-frame-id', firstFrameId);
    await expect(player).toBeVisible();
  }
  await alignment.press('Enter');
  await field.fill('2');
  await field.press('Enter');
  await expect(player).toBeVisible();
  await expect(boxes).toHaveCount(0);
  const nearest = page.getByRole('button', { name: 'Nearest frame with boxes' });
  await nearest.press('Enter');
  await expect(frame).toHaveAttribute('data-frame-id', firstFrameId);
  await expect(boxes).toHaveAttribute('data-frame-id', firstFrameId);
  await field.fill('55');
  await field.press('Enter');
  await expect(page.getByText(/^Player tracking has reached/)).toBeVisible();
  await expect(player).toHaveCount(0);
  await expect(boxes).toHaveCount(0);
  await nearest.press('Enter');
  await expect(boxes).toBeVisible();
  await expect(player).toBeVisible();
  await field.fill('1');
  await field.press('Enter');
  const source = page.getByRole('button', { name: 'Select Open recording – Local H.264 (recording) in run' });
  await source.press('Enter');
  await expect(player).toHaveCount(0);
  await panelDisplay.selectOption({ label: 'Add Results panel' });
  await expect(source).toHaveAttribute('aria-pressed', 'true');
  await expect(player).toHaveCount(0);
  await expect(results.getByText('Player 1', { exact: true })).toBeVisible();
  await replay.press('Enter');
  await expect(player).toBeVisible();
  await expect(page.getByText(/^Tracking in progress\./)).toBeVisible();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1900, height: 1000 }]) {
    await page.setViewportSize(viewport);
    for (const name of ['Workflow editor', 'Frame viewer', 'Execution Gantt', 'Step inspector', 'Results']) {
      await expect(page.getByRole('region', { name, exact: true })).toBeInViewport({ ratio: 1 });
    }
    for (const control of [page.getByRole('button', { name: 'Next sample', exact: true }), field,
      page.getByRole('region', { name: 'Estimated player distances' }), page.getByRole('region', { name: 'Court map' }), frame]) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
  }
  await page.getByRole('button', { name: 'Next sample' }).press('Enter');
  await expect(frame).not.toHaveAttribute('data-frame-id', firstFrameId);
  const sampleFrame = await frame.getAttribute('data-frame-id');
  await page.getByLabel('Step inspector display').selectOption({ label: 'Results' });
  await expect(results).toHaveCSS('grid-area', 'inspector-slot');
  await expect(page.getByRole('region', { name: 'Step inspector' })).toHaveCSS('grid-area', 'side-slot');
  await expect(frame).toHaveAttribute('data-frame-id', sampleFrame!);
  await tracking.press('Enter');
  await expect(player).toBeVisible();
  await field.fill('2');
  await field.press('Enter');
  await expect(page.getByText('Player positions are interpolated between tracked samples.')).toBeVisible();
  await expect(player).toBeVisible();
  await expect(boxes).toHaveCount(0);
  await field.fill('55');
  await field.press('Enter');
  await expect(player).toHaveCount(0);
  await expect(page.getByText(/^Player tracking has reached/)).toBeVisible();
  await expect(results.getByText('Distance estimates will appear when tracking reaches this frame.')).toBeVisible();
  await expect(results.getByRole('region', { name: 'Court map' })).toHaveCount(0);
  await expect(run).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel workflow', exact: true }).click();
  await expect(page.getByText('Workflow cancelled.', { exact: true })).toBeVisible();
  await field.fill('1');
  await field.press('Enter');
  await expect(boxes).toHaveCount(0);
  await expect(player).toHaveCount(0);
  await expect(results.getByText('Run the workflow again to see player results.')).toBeVisible();

  await replay.press('Enter');
  await run.click();
  await expect(boxes).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('extend-alignment')));
  await expect(player).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-alignment')));
  await expect(page.getByText('Workflow complete.', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export diagnostics', exact: true }).click();
  const trace: FlowRun = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  const alignmentEnd = trace.nodes.find(({ id }) => id === 'alignment')!.finishedMs!;
  for (const step of ['people', 'tracks', 'replay']) {
    expect(trace.nodes.find(({ id }) => id === step)?.startedMs).toBeLessThan(alignmentEnd);
  }
  expect(trace.detections?.length).toBe(trace.framePlan?.players.length);
  expect(trace.players?.status).toBe('tracked');
  expect(trace.replay?.trackedThroughUs).toBe(trace.players?.status === 'tracked' ? trace.players.endUs : undefined);
  await run.click();
  await expect(tracking).toContainText('Cached');
  await expect(replay).toContainText('Cached');
  await expect(player).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByLabel('Close Results panel').click();
  await panelDisplay.selectOption({ label: 'Add Results panel' });
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();
  await pause.click();
  await page.setViewportSize({ width: 390, height: 844 });
  const stats = results;
  await expect(stats).toBeVisible();
  const statsBox = (await stats.boundingBox())!;
  const frameBox = (await frame.boundingBox())!;
  expect(statsBox.y).toBeGreaterThanOrEqual(frameBox.y + frameBox.height);
  expect(statsBox.x + statsBox.width).toBeLessThanOrEqual(390);
  await page.reload();
  await expect(page.getByLabel('Results display')).toHaveValue('results');
  await expect(results.getByText('Open a recording to see player results.')).toBeVisible();
  await expect(panelDisplay.locator('optgroup[label="Open alongside"]')).toHaveCount(0);
});

test('holds the replay picture still across sampled and interpolated frames', async ({ page }) => {
  await page.setViewportSize({ width: 1380, height: 940 });
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
  const viewer = page.getByRole('region', { name: 'Frame viewer', exact: true });
  const box = viewer.getByRole('img', { name: '1 person box', exact: true });
  await expect(box).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('extend-alignment')));
  await expect(viewer.locator('.player-tag', { hasText: 'Player 1' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-alignment')));
  await expect(page.getByText('Workflow complete.', { exact: true })).toBeVisible();

  const image = viewer.locator('.frame-image');
  const sampledBounds = await image.boundingBox();
  const nearest = viewer.getByRole('button', { name: 'Nearest frame with boxes' });
  await expect(nearest).toBeDisabled();
  const field = viewer.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('2');
  await field.press('Enter');
  await expect(viewer.getByText('Player positions are interpolated between tracked samples.')).toBeVisible();
  expect(await image.boundingBox()).toEqual(sampledBounds);
  await expect(nearest).toBeEnabled();

  await viewer.getByRole('button', { name: 'Play', exact: true }).click();
  const video = viewer.getByTestId('recording-video');
  await expect(video).toHaveAttribute('aria-hidden', 'false');
  const states = await image.evaluate(async (element) => {
    const panel = element.closest('.pipeline-viewer')!;
    const pictureBounds = new Set<string>();
    const inspectionRows = new Set<string>();
    const hasBoxes = new Set<boolean>();
    const recording = element.querySelector('video')!;
    do {
      await new Promise(requestAnimationFrame);
      if (recording.paused) break;
      pictureBounds.add(JSON.stringify(element.getBoundingClientRect()));
      inspectionRows.add(panel.querySelector('.pipeline-viewer-notes')!.textContent!);
      hasBoxes.add(Boolean(element.querySelector('[aria-label="1 person box"]')));
    } while (hasBoxes.size < 2);
    return { pictures: pictureBounds.size, rows: inspectionRows.size, sampleStates: hasBoxes.size };
  });
  expect(states).toEqual({ pictures: 1, rows: 1, sampleStates: 2 });
  await nearest.press('Enter');
  await expect(viewer.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(box).toBeVisible();
  await expect(viewer.getByText('1 person box on this frame.')).toBeVisible();
});

test('keeps competing player branches separate while inspecting their shared alignment', async ({ page }) => {
  const extra = { ...nearSideFlow.nodes.find(({ id }) => id === 'people')!, id: 'alternate' };
  const graph = {
    ...nearSideFlow, nodes: [...nearSideFlow.nodes, extra],
    edges: [...nearSideFlow.edges, ...nearSideFlow.edges.filter(({ to }) => to.node === 'people')
      .map(({ from, to }) => ({ from, to: { ...to, node: extra.id } }))],
  };
  await page.getByLabel('Workspace JSON', { exact: true }).setInputFiles({
    name: 'two-detectors.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)),
  });
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
  const boxes = page.getByRole('img', { name: '1 person box', exact: true });
  const player = page.locator('.rally-player-pin .player-tag');
  await expect(boxes).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('extend-alignment')));
  await expect(player).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-alignment')));
  await expect(page.getByText('Workflow complete.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Select Align frames – Court offsets and cut detection (alignment) in run' }).press('Enter');
  await expect(page.getByText('Select a Player detection step to see boxes for its branch.')).toBeVisible();
  await expect(boxes).toHaveCount(0);
  await expect(player).toHaveCount(0);
  await page.getByRole('button', { name: 'Select Detect players – EfficientDet Lite0 (near-side crop) (alternate) in run' }).press('Enter');
  await expect(boxes).toBeVisible();
  await expect(player).toHaveCount(0);
  await page.getByRole('button', { name: 'Select Detect players – EfficientDet Lite0 (near-side crop) (people) in run' }).press('Enter');
  await expect(player).toBeVisible();
});
