import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { FlowGraph, FlowRun } from '../../src/analysis/flow/contracts';
import type { PresentationReviewMedia } from '../../src/media/contracts';

const recording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));
const noCourtRecording = fileURLToPath(new URL('../../.tmp/browser-fixtures/unverified-retimed.mp4', import.meta.url));

// Serve deterministic algorithm evidence while letting the real picker, decoder and review clock run.
function createAnalysisFlow(media: PresentationReviewMedia) {
  let sequence = 0;
  let stop: (() => void) | undefined;
  async function run(graph: FlowGraph, publish: (result: unknown) => void) {
    const id = `fixture-run-${++sequence}`;
    const fullFrame = graph.nodes.some(({ algorithm }) => algorithm.id === 'efficientdet-full-frame');
    const first = media.index.frames[0];
    const missing = media.index.frames[10];
    const corners = [{ x: 70, y: 318 }, { x: 575, y: 318 }, { x: 500, y: 100 }, { x: 144, y: 100 }];
    const alignment = [
      { frameId: first.id, timeUs: first.presentationUs, offset: { x: 3, y: -2 }, cutBefore: false },
      { frameId: missing.id, timeUs: missing.presentationUs, offset: null, cutBefore: true },
    ];
    const detections = alignment.map((evidence) => ({
      ...evidence, boxes: evidence.offset === null ? [] : [{ x: fullFrame ? 220 : 200, y: 120, width: 25, height: 75, score: .88, eligible: true }],
    }));
    const court = { status: 'detected', corners, lines: [] };
    const player = {
      id: '1', name: 'Player 1', edges: [], marks: [{ time: first.presentationUs,
        pointPx: { x: 210, y: 195 }, pointM: { x: 2, y: 3 }, headPx: { x: 210, y: 122 } }],
    };
    const players = { status: 'tracked', startUs: first.presentationUs, endUs: media.index.frames.at(-1)!.presentationUs,
      tracks: { toSource: [50, 0, 110, 0, 25, 120, 0, 0, 1], tracks: [player] } };
    const framePlan = { court: [], players: [first, missing].map((frame, index) => ({
      frameId: frame.id, presentationIndex: index === 0 ? 0 : 10, presentationUs: frame.presentationUs,
    })) };
    const common = { id, graph, source: media.index.clip, framePlan };
    const result = {
      ...common, phase: 'complete', court, alignment, detections, players,
      nodes: graph.nodes.map((node) => ({ id: node.id, status: fullFrame && node.id === 'court' ? 'reused' : 'complete' })),
    };
    publish({ ...common, phase: 'running', court, alignment, nodes: [{ id: 'people', status: 'running', done: 1, total: 2 }] });
    const cancelled = await new Promise<boolean>((resolve) => {
      const finish = () => resolve(false);
      window.addEventListener('flow-fixture-finish', finish, { once: true });
      stop = () => {
        window.removeEventListener('flow-fixture-finish', finish);
        resolve(true);
      };
      window.addEventListener('flow-fixture-stale', () => publish(result), { once: true });
    });
    stop = undefined;
    return cancelled ? { ...common, phase: 'cancelled', nodes: [{ id: 'people', status: 'cancelled' }] } : result;
  }
  return { run, cancel: () => stop?.(), dispose: () => stop?.() };
}

async function openFlow(page: Page) {
  await page.route(/\/src\/analysis\/flow\/browser\/index\.ts(?:\?.*)?$/, (route) => route.fulfill({
    contentType: 'text/javascript', body: `export ${createAnalysisFlow.toString()}`,
  }));
  await page.goto('/?analysis=flow');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await expect(page.getByRole('heading', { name: 'Analysis flow', exact: true })).toBeVisible();
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', /:\d+$/);
}

async function goToFrame(page: Page, frame: number) {
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill(String(frame));
  await field.press('Enter');
  await expect(page.getByText(`${frame} / 60`, { exact: true })).toBeVisible();
}

test('compares run A and B on the exact decoded frame and exports the selected run', async ({ page }) => {
  await openFlow(page);
  await page.getByRole('button', { name: 'Run analysis' }).press('Enter');
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-finish')));
  await expect(page.getByText('Analysis complete.')).toBeVisible();
  await page.getByRole('button', { name: 'Pin as run A' }).press('Enter');
  const selected = page.getByRole('img', { name: '1 person box' });
  const frameId = await page.getByTestId('review-frame').getAttribute('data-frame-id');
  await expect(selected).toHaveAttribute('data-frame-id', frameId!);
  await expect(selected.locator('rect')).toHaveAttribute('x', '200');
  await expect(page.getByRole('img', { name: 'Detected badminton court', exact: true })).toBeVisible();
  await expect(page.locator('.rally-player-pin').filter({ hasText: 'Player 1' })).toBeVisible();
  await page.getByText('Detection details', { exact: true }).click();
  await expect(page.getByText('88% detector confidence · Eligible for tracking')).toBeVisible();

  await page.getByRole('combobox', { name: 'Player detector' }).selectOption({ label: 'Full frame' });
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-finish')));
  await expect(page.getByText('Analysis complete.')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Court fit' })).toContainText('Reused');
  await expect(selected).toHaveAttribute('data-frame-id', frameId!);
  await expect(selected.locator('rect')).toHaveAttribute('x', '220');
  await page.getByRole('button', { name: 'Run A', exact: true }).click();
  await expect(selected.locator('rect')).toHaveAttribute('x', '200');
  await page.getByRole('button', { name: 'Run B', exact: true }).click();
  await expect(selected.locator('rect')).toHaveAttribute('x', '220');

  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export run JSON' }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('smartsmash-flow-b.json');
  const result = JSON.parse(await readFile((await download.path())!, 'utf8')) as FlowRun;
  expect(result.phase).toBe('complete');
  expect(result.detections?.[0].frameId).toBe(frameId);
  expect(result.detections?.[0].boxes[0].x).toBe(220);

  await page.getByRole('checkbox', { name: 'Person boxes' }).uncheck();
  await expect(selected).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Person boxes' }).check();
  await expect(selected).toBeVisible();
  await goToFrame(page, 2);
  await expect(selected).toHaveCount(0);
  await expect(page.getByText('This frame was skipped by the detector sampling plan.')).toBeVisible();
  await page.getByRole('button', { name: 'Next sample' }).press('Enter');
  await expect(page.getByText('11 / 60', { exact: true })).toBeVisible();
  await expect(page.getByText('Court alignment was unavailable for this sample.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Detected badminton court', exact: true })).toHaveCount(0);
  await expect(page.getByText('Presentation time 0.333 s')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('plays while running, cancels and ignores late evidence after leaving a recording', async ({ page }) => {
  await openFlow(page);
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByText('Analysis running…')).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.getByTestId('recording-video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2);
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await expect(page.getByText('Analysis cancelled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export run JSON' })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-stale')));
  await expect(page.getByText('Analysis cancelled.')).toBeVisible();

  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear session' }).click();
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourtRecording);
  await expect(page.getByText('Ready to analyze.')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-stale')));
  await expect(page.getByText('Ready to analyze.')).toBeVisible();
  await expect(page.getByRole('img', { name: '1 person box' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pin as run A' })).toBeDisabled();
});

test('plays a no-court recording and explains blocked stages', async ({ page }) => {
  await page.goto('/?analysis=flow');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourtRecording);
  await page.getByRole('button', { name: 'Run analysis' }).click();
  const nodes = page.getByRole('list', { name: 'Analysis steps' });
  await expect(nodes.getByRole('listitem').filter({ hasText: 'Court fit' })).toContainText('Unavailable', { timeout: 30_000 });
  await expect(nodes.getByRole('listitem').filter({ hasText: 'Player detection' })).toContainText('Blocked');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(page.getByRole('img', { name: 'Detected badminton court', exact: true })).toHaveCount(0);
});
