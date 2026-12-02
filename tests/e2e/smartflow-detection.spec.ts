import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { BadmintonStageHost, FlowRun, PlayerDetectionSample } from '../../src/analysis/badminton';

const recording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));

// Hold alignment after two samples so the real graph runner and viewer can be inspected mid-run.
function progressiveHost(): Partial<BadmintonStageHost> {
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
      await new Promise<void>((resolve) => {
        function release() {
          window.removeEventListener('finish-alignment', release);
          signal.removeEventListener('abort', release);
          resolve();
        }
        window.addEventListener('finish-alignment', release);
        signal.addEventListener('abort', release);
      });
      signal.throwIfAborted();
      onChunk?.(evidence.slice(2));
      return { status: 'ok', value: evidence };
    },
    async detectPlayersStream(_court, frames, batches, _settings, signal, progress, onChunk) {
      const samples: PlayerDetectionSample[] = [];
      for await (const batch of batches) {
        signal.throwIfAborted();
        const rows = batch.map((row) => ({
          ...row, boxes: [{ x: 125, y: 80, width: 35, height: 110, score: .88, eligible: true }], players: [],
        }));
        samples.push(...rows);
        onChunk?.(rows);
        progress(samples.length, frames.length);
      }
      return { status: 'ok', value: samples };
    },
  };
}

test('shows sampled player boxes while alignment is still running', async ({ page }) => {
  await page.route(/\/src\/analysis\/flow\/browser\/services\.ts(?:\?t=\d+)?$/, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `import { openBrowserStageHost as realHost } from '/src/analysis/flow/browser/services.ts?original';
      export function openBrowserStageHost(media) { return { ...realHost(media), ...(${progressiveHost.toString()})() }; }`,
  }));
  await page.goto('/rd-pipeline.html');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  const run = page.getByRole('button', { name: 'Run analysis', exact: true });
  const detector = page.getByRole('button', { name: 'Select Player detection (people) in run' });
  const alignment = page.getByRole('button', { name: 'Select Alignment and cuts (alignment) in run' });
  const boxes = page.getByRole('img', { name: '1 person box', exact: true });
  const frame = page.getByTestId('review-frame');
  await run.click();
  await detector.press('Enter');
  await expect(boxes).toBeVisible();
  const firstFrameId = (await frame.getAttribute('data-frame-id'))!;
  await expect(boxes).toHaveAttribute('data-frame-id', firstFrameId);
  await expect(detector).toContainText('Running');
  await expect(alignment).toContainText('Running');
  await page.getByRole('button', { name: 'Select Replay overlays (replay) in run' }).press('Enter');
  await expect(boxes).toBeVisible();
  await page.getByRole('button', { name: 'Next sample', exact: true }).click();
  await expect(frame).not.toHaveAttribute('data-frame-id', firstFrameId);
  await expect(boxes).toHaveAttribute('data-frame-id', (await frame.getAttribute('data-frame-id'))!);
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('2');
  await field.press('Enter');
  await expect(page.getByText('The selected step has no sample on this frame.')).toBeVisible();
  await expect(boxes).toHaveCount(0);
  await field.fill('12');
  await field.press('Enter');
  await expect(boxes).toHaveCount(0);
  await expect(page.getByText(/^Player detection has reached/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
  await expect(page.getByText('Analysis cancelled.', { exact: true })).toBeVisible();
  await field.fill('1');
  await field.press('Enter');
  await expect(boxes).toHaveCount(0);

  await run.click();
  await expect(boxes).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-alignment')));
  await expect(page.getByText('Analysis complete.', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export diagnostics', exact: true }).click();
  const trace: FlowRun = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(trace.nodes.find(({ id }) => id === 'people')?.startedMs).toBeLessThan(
    trace.nodes.find(({ id }) => id === 'alignment')!.finishedMs!,
  );
  expect(trace.detections?.length).toBe(trace.framePlan?.players.length);
});
