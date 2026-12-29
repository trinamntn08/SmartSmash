import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { FlowGraph } from '../../src/flow';
import { fullBadmintonFlow, type FlowRun } from '../../src/analysis/badminton';
import { edge, node } from '../../src/analysis/badminton/graph';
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
    const full = graph.nodes.some(({ contract }) => contract.id === 'rally.segment');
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
      ...(full && {
        net: { kind: 'estimated', points: [{ x: 123, y: 250 }, { x: 123, y: 190 }, { x: 500, y: 190 }, { x: 500, y: 250 }], floorYM: null },
        shuttleCandidates: [{ ...alignment[0], candidates: [{ point: { x: 278, y: 141 }, strength: .8 }] }],
        shuttleTracks: [{ ...alignment[0], point: { x: 275, y: 138 }, segment: 0 }],
        contacts: [{ timeUs: first.presentationUs, earliestUs: first.presentationUs, latestUs: first.presentationUs + 33_334,
          frameId: first.id, kind: 'return', side: 'near', confidence: 'medium', evidence: [] }],
        rallies: { reviewedThroughUs: missing.presentationUs,
          intervals: [{ start: { timeUs: first.presentationUs }, end: { timeUs: missing.presentationUs }, completeness: 'partial' }] },
      }),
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
  await expect(page.getByRole('heading', { name: 'Analysis workflow', exact: true })).toBeVisible();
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
  await page.getByRole('button', { name: 'Run workflow' }).press('Enter');
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-finish')));
  await expect(page.getByText('Workflow complete.')).toBeVisible();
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
  await page.getByRole('button', { name: 'Run workflow' }).click();
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-finish')));
  await expect(page.getByText('Workflow complete.')).toBeVisible();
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
  await page.getByRole('button', { name: 'Run workflow' }).click();
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Player detector' }).selectOption({ label: 'Near-side crop' });
  await expect(page.getByText('Ready to run.')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-stale')));
  await expect(page.getByRole('button', { name: 'Run B', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Run A', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('plays while running, cancels and ignores late evidence after leaving a recording', async ({ page }) => {
  await openFlow(page);
  await page.getByRole('button', { name: 'Run workflow' }).click();
  await expect(page.getByText('Workflow running…')).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.getByTestId('recording-video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2);
  await page.getByRole('button', { name: 'Cancel workflow' }).click();
  await expect(page.getByText('Workflow cancelled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export run JSON' })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-stale')));
  await expect(page.getByText('Workflow cancelled.')).toBeVisible();

  await page.getByRole('button', { name: 'Run workflow' }).click();
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear session' }).click();
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourtRecording);
  await expect(page.getByText('Ready to run.')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-stale')));
  await expect(page.getByText('Ready to run.')).toBeVisible();
  await expect(page.getByRole('img', { name: '1 person box' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pin as run A' })).toBeDisabled();
});

test('plays a no-court recording and explains blocked stages', async ({ page }) => {
  await page.goto('/?analysis=flow');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourtRecording);
  await page.getByRole('button', { name: 'Run workflow' }).click();
  const nodes = page.getByRole('list', { name: 'Analysis steps' });
  await expect(nodes.getByRole('listitem').filter({ hasText: 'Court fit' })).toContainText('Unavailable', { timeout: 30_000 });
  await expect(nodes.getByRole('listitem').filter({ hasText: 'Player detection' })).toContainText('Blocked');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(page.getByRole('img', { name: 'Detected badminton court', exact: true })).toHaveCount(0);
});

test('refuses another connection at the graph limit and allows a broken draft to be repaired', async ({ page }) => {
  await page.goto('/?analysis=flow');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourtRecording);
  const draft: FlowGraph = {
    ...fullBadmintonFlow,
    edges: Array.from({ length: 256 }, () => edge('recording', 'source', 'samples', 'source')),
  };
  const editor = page.getByRole('region', { name: 'Workflow editor' });
  await editor.getByLabel('Workflow JSON file').setInputFiles({
    name: 'full-draft.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(draft)),
  });
  await expect(editor.getByText(/256 connections/)).toBeVisible();
  await editor.getByText('Edit steps and connections', { exact: true }).press('Enter');
  const court = editor.locator('[data-node-id="court"]');
  await court.locator('summary').press('Enter');
  const frames = court.getByRole('combobox', { name: 'Frames input' });
  await frames.selectOption('samples');
  expect(await frames.inputValue()).toBe('');
  await expect(editor.getByRole('alert')).toContainText('256 connections');
  const samples = editor.locator('[data-node-id="samples"]');
  await samples.locator('summary').press('Enter');
  await samples.getByRole('combobox', { name: 'Source input' }).selectOption('');
  await frames.selectOption('samples');
  await expect(frames).toHaveValue('samples');
  await expect(editor.getByRole('alert')).toHaveCount(0);
});

test('edits typed connections, validates the graph and reopens the exact saved graph on the same recording', async ({ page }) => {
  await page.goto('/?analysis=flow');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourtRecording);
  const editor = page.getByRole('region', { name: 'Workflow editor' });
  await editor.getByRole('combobox', { name: 'Workflow preset' }).selectOption({ label: 'Full badminton' });
  await editor.getByText('Edit steps and connections', { exact: true }).press('Enter');

  const people = editor.locator('[data-node-id="people"]');
  await people.locator('summary').press('Enter');
  await people.getByRole('combobox', { name: 'Algorithm' }).selectOption({ label: 'Full frame' });
  const threshold = people.getByRole('spinbutton', { name: 'Person score threshold' });
  await threshold.fill('2');
  await expect(editor.getByRole('heading', { name: 'Workflow needs attention' })).toBeVisible();
  const run = page.getByRole('button', { name: 'Run workflow' });
  await expect(run).toBeDisabled();
  await threshold.fill('0.4');
  await expect(run).toBeEnabled();

  await editor.getByRole('combobox', { name: 'Step type' }).selectOption({ label: 'Court fit' });
  await editor.getByRole('button', { name: 'Add step' }).press('Enter');
  await expect(editor.getByText('Missing required input court-fit.frames.')).toBeVisible();
  const secondCourt = editor.locator('[data-node-id="court-fit"]');
  await secondCourt.locator('summary').press('Enter');
  const framesInput = secondCourt.getByRole('combobox', { name: 'Frames input' });
  await expect(framesInput.locator('option')).toHaveText(['Disconnected', 'samples.plan']);
  await framesInput.selectOption('samples');

  const shuttle = editor.locator('[data-node-id="shuttle"]');
  await shuttle.locator('summary').press('Enter');
  const courtInput = shuttle.getByRole('combobox', { name: 'Court input' });
  await expect(courtInput.locator('option')).toHaveText(['Disconnected', 'court.fit', 'court-fit.fit']);
  await courtInput.selectOption('court-fit');

  const net = editor.locator('[data-node-id="net"]');
  await net.locator('summary').press('Enter');
  await net.getByRole('button', { name: 'Remove net' }).press('Enter');
  await expect(net).toHaveCount(0);
  const replay = editor.locator('[data-node-id="replay"]');
  await replay.locator('summary').press('Enter');
  await replay.getByRole('combobox', { name: 'Detections input' }).selectOption('');
  await expect(run).toBeEnabled();
  const savedEvent = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Save workflow JSON' }).click();
  const saved = await savedEvent;
  const path = (await saved.path())!;
  const savedGraph = JSON.parse(await readFile(path, 'utf8')) as FlowGraph;
  expect(savedGraph.edges).toContainEqual({ from: { node: 'court-fit', port: 'fit' }, to: { node: 'shuttle', port: 'court' } });
  expect(savedGraph.edges.some(({ from, to }) => from.node === 'net' || to.node === 'net')).toBe(false);

  const initialFrame = await page.getByTestId('review-frame').getAttribute('data-frame-id');
  await run.click();
  await expect(page.getByText('Workflow complete.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Pin as run A' }).click();
  await editor.getByRole('combobox', { name: 'Workflow preset' }).selectOption({ label: 'Near-side players' });
  await editor.getByLabel('Workflow JSON file').setInputFiles({
    name: saved.suggestedFilename(), mimeType: 'application/json', buffer: await readFile(path),
  });
  await expect(shuttle).toHaveCount(1);
  if (!await courtInput.isVisible()) await shuttle.locator('summary').press('Enter');
  await expect(courtInput).toHaveValue('court-fit');
  await expect(page.getByRole('combobox', { name: 'Player detector', exact: true })).toHaveValue('efficientdet-full-frame');
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', initialFrame!);

  await run.click();
  await expect(page.getByText('Workflow complete.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Previous sample', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next sample', exact: true })).toHaveCount(0);
  const resultEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export run JSON' }).click();
  const result = JSON.parse(await readFile((await (await resultEvent).path())!, 'utf8')) as FlowRun;
  expect(result.graph).toEqual(savedGraph);
  expect(result.framePlan?.players[0].frameId).toBe(initialFrame);
  expect(result.detections).toBeUndefined();
  expect(result.nodes.some(({ id, status }) => id === 'recording' && status === 'reused')).toBe(true);
});

test('draws evidence from a saved full workflow with audio on its exact displayed source frame', async ({ page }) => {
  await openFlow(page);
  const savedGraph: FlowGraph = {
    ...fullBadmintonFlow,
    nodes: [...fullBadmintonFlow.nodes, node('audio', 'audio.transients', 'aac-transients')],
    edges: [...fullBadmintonFlow.edges, edge('recording', 'source', 'audio', 'source'), edge('audio', 'transients', 'contacts', 'audio')],
  };
  await page.getByLabel('Workflow JSON file').setInputFiles({
    name: 'full-with-audio.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(savedGraph)),
  });
  await expect(page.getByRole('combobox', { name: 'Workflow preset' })).toHaveValue('custom');
  await page.getByRole('button', { name: 'Run workflow' }).click();
  await expect(page.getByRole('progressbar', { name: 'Player detection progress' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('flow-fixture-finish')));
  await expect(page.getByText('Workflow complete.')).toBeVisible();
  const shuttle = page.getByRole('img', { name: '1 shuttle candidate and tracked shuttle' });
  const net = page.getByRole('img', { name: 'Estimated net' });
  const image = page.getByTestId('review-frame');
  await expect(shuttle).toHaveAttribute('data-frame-id', (await image.getAttribute('data-frame-id'))!);
  await expect(shuttle.locator('.flow-shuttle-track')).toHaveAttribute('cx', '275');
  await expect(net.locator('polyline')).toHaveAttribute('points', /^126,248/);
  const rally = page.getByRole('region', { name: 'Experimental rally evidence' });
  await expect(rally).toContainText('Possible return contact at 0.000 s. Video window 0.000 s to 0.033 s.');
  await expect(rally).toContainText('Partial rally from 0.000 s to 0.333 s.');
  await goToFrame(page, 11);
  await expect(shuttle).toHaveCount(0);
  await expect(net).toHaveCount(0);
  await expect(rally.getByText('Possible return', { exact: false })).toHaveCount(0);
});
