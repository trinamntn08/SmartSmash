import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { FlowGraph } from '../../src/flow';
import { fullBadmintonFlow, nearSideFlow, type FlowRun } from '../../src/analysis/badminton';

const recording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));
const noCourt = fileURLToPath(new URL('../../.tmp/browser-fixtures/unverified-retimed.mp4', import.meta.url));
const preset: FlowGraph = {
  schemaVersion: 1, id: 'alternate-sampling',
  nodes: [
    { id: 'source', contract: { id: 'recording.input', version: 1 }, algorithm: { id: 'local-avc', version: 1 }, params: {} },
    ...['fast', 'slow'].map((id) => ({
      id, contract: { id: 'frames.plan', version: 1 }, algorithm: { id: 'court-and-player-samples', version: 1 },
      params: { periodUs: id === 'fast' ? 166_667 : 700_000 },
    })),
  ],
  edges: [{ from: { node: 'source', port: 'source' }, to: { node: 'fast', port: 'source' } }],
};

async function openWorkspace(page: Page, workspace: unknown) {
  await page.getByLabel('Workspace JSON', { exact: true }).setInputFiles({
    name: 'alternate-sampling.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(workspace)),
  });
}

async function downloadJson(page: Page, command: string) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: command, exact: true }).click();
  return JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
}

const workflowButton = (page: Page) => page.getByRole('button', { name: /^Analysis workflow/ });

async function selectWorkflow(page: Page, name: string) {
  await workflowButton(page).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}

async function importGraph(page: Page, name: string, value: unknown) {
  await workflowButton(page).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Import workflow JSON…' }).click();
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
}

test('opens recordings and exports the current workflow from the keyboard-accessible toolbar', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const file = page.getByRole('button', { name: 'File', exact: true });
  const menu = page.getByRole('menu', { name: 'File' });
  const openRecording = menu.getByRole('menuitem', { name: 'Open recording…' });
  const openWorkspace = menu.getByRole('menuitem', { name: 'Open workspace…' });
  const workflows = workflowButton(page);
  const libraryMenu = page.getByRole('menu', { name: 'Analysis workflow' });
  const exportGraph = libraryMenu.getByRole('menuitem', { name: 'Export workflow JSON' });
  await expect(menu).toBeHidden();
  await file.press('ArrowDown');
  await expect(openRecording).toBeFocused();
  await expect(menu.getByRole('menuitem', { name: 'Export workflow JSON' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Export diagnostics' })).toBeDisabled();
  await openRecording.press('ArrowDown');
  await expect(openWorkspace).toBeFocused();
  await openWorkspace.press('Escape');
  await expect(file).toBeFocused();
  await expect(menu).toBeHidden();

  await workflows.press('Enter');
  const near = libraryMenu.getByRole('menuitemradio', { name: 'Near-side players' });
  await expect(near).toBeChecked();
  const triggerBounds = (await workflows.boundingBox())!;
  const menuBounds = (await libraryMenu.boundingBox())!;
  expect(menuBounds.y).toBeGreaterThanOrEqual(triggerBounds.y + triggerBounds.height - 1);
  expect(Math.abs(menuBounds.x - triggerBounds.x)).toBeLessThan(2);
  await expect(near).toBeFocused();
  await near.press('End');
  await expect(exportGraph).toBeFocused();
  const download = page.waitForEvent('download');
  await exportGraph.press('Enter');
  expect(JSON.parse(await readFile((await (await download).path())!, 'utf8'))).toEqual(nearSideFlow);
  await expect(workflows).toBeFocused();
  await file.click();
  await page.getByRole('heading', { name: 'SmartFlow', exact: true }).click();
  await expect(menu).toBeHidden();

  await file.click();
  const choose = page.waitForEvent('filechooser');
  await openRecording.click();
  await (await choose).setFiles(recording);
  await expect(page.getByRole('button', { name: 'Run workflow', exact: true })).toBeEnabled();
});

test('shows the active workflow after switching, editing and restoring the graph', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const selected = workflowButton(page);
  await expect(selected).toContainText('Near-side players');
  await selected.press('ArrowDown');
  await page.getByRole('menuitemradio', { name: 'Near-side players' }).press('ArrowDown');
  await page.getByRole('menuitemradio', { name: 'Full badminton' }).press('Enter');
  await expect(selected).toContainText('Full badminton');
  const nodes = page.getByRole('region', { name: 'Workflow editor', exact: true }).locator('[data-node-id]');
  await expect(nodes).toHaveCount(fullBadmintonFlow.nodes.length);
  await expect(nodes.getByRole('button', { name: /^Select Detect audio transients/ })).toHaveCount(0);
  await expect(page.getByLabel('Step type', { exact: true }).getByRole('option', { name: /^Detect audio transients/ })).toHaveCount(1);

  await page.getByRole('button', { name: 'Remove step', exact: true }).click();
  await expect(selected).toContainText('Custom workflow');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(selected).toContainText('Full badminton');
  await page.reload();
  await expect(selected).toContainText('Full badminton');
  await selectWorkflow(page, 'Near-side players');
  await expect(selected).toContainText('Near-side players');
  await expect(nodes).toHaveCount(nearSideFlow.nodes.length);

  await openWorkspace(page, { ...nearSideFlow, edges: nearSideFlow.edges.slice(1) });
  await expect(selected).toContainText('Custom workflow');
  await page.reload();
  await expect(selected).toContainText('Custom workflow');
});

test('imports, edits and exports reusable workflows with the same graph ID', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const selected = workflowButton(page);
  await page.getByLabel('Frame viewer display').selectOption({ label: 'Add Results panel' });
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await expect(page.getByText('Ready to run.', { exact: true })).toBeVisible();
  await importGraph(page, 'Sampling comparison.json', preset);
  await expect(selected).toContainText('Sampling comparison');
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toBeVisible();
  await expect(page.getByText('Ready to run.', { exact: true })).toBeVisible();
  await importGraph(page, 'Duplicate.json', preset);
  await expect(selected).toContainText('Sampling comparison');

  await page.locator('[data-node-id="slow"]').getByRole('button', { name: /^Select / }).press('Enter');
  await page.getByRole('button', { name: 'Remove step', exact: true }).click();
  await expect(selected).toContainText('Custom workflow');
  await selected.click();
  await page.getByRole('menuitem', { name: 'Export workflow JSON' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export workflow JSON' });
  await dialog.getByLabel('Workflow name').fill('Fast sampling');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Fast sampling.json');
  const exported = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(exported).toEqual({ ...preset, nodes: preset.nodes.slice(0, 2) });
  await expect(selected).toContainText('Fast sampling');
  await importGraph(page, 'Invalid.json', { workspaceVersion: 1, graph: preset });
  await expect(page.getByRole('alert')).toContainText('Choose a workflow');
  await expect(selected).toContainText('Fast sampling');

  await selectWorkflow(page, 'Full badminton');
  await page.reload();
  await selected.click();
  const saved = page.getByRole('group', { name: 'Saved workflows' });
  await expect(saved.getByRole('menuitemradio')).toHaveCount(2);
  await saved.getByRole('menuitemradio', { name: 'Sampling comparison' }).click();
  const nodes = page.getByRole('region', { name: 'Workflow editor', exact: true }).locator('[data-node-id]');
  await expect(nodes).toHaveCount(3);
  await selectWorkflow(page, 'Fast sampling');
  await expect(nodes).toHaveCount(2);
});

test('can cancel naming a workflow and download it when local storage is full', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await page.getByRole('button', { name: 'Remove step', exact: true }).click();
  const workflows = workflowButton(page);
  const field = page.getByRole('textbox', { name: 'Workflow name' });
  await workflows.click();
  await page.getByRole('menuitem', { name: 'Export workflow JSON' }).click();
  await expect(field).toBeFocused();
  await field.fill('Temporary');
  await field.press('Escape');
  await expect(workflows).toBeFocused();
  await workflows.click();
  await expect(page.getByRole('group', { name: 'Saved workflows' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Export workflow JSON' }).click();
  await expect(field).toHaveValue(nearSideFlow.id);
  await field.fill('Near-side experiment');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
  });
  const pending = page.waitForEvent('download');
  await field.press('Enter');
  expect((await pending).suggestedFilename()).toBe('Near-side experiment.json');
  await expect(page.getByRole('alert')).toContainText('could not save this workflow');
  await expect(workflows).toContainText('Custom workflow');
});

test('undoes a workflow, an opened workspace or an imported graph that replaced a custom workflow', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const selected = workflowButton(page);
  const graph = page.getByRole('region', { name: 'Workflow editor', exact: true });
  const nodes = graph.locator('[data-node-id]');
  const source = graph.locator('[data-node-id="recording"]');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  await page.getByRole('button', { name: 'Remove step', exact: true }).click();
  const presetPosition = await source.getAttribute('style');
  const heading = (await source.getByRole('button', { name: 'Select Open recording – Local H.264 (recording)', exact: true }).boundingBox())!;
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await page.mouse.down();
  await page.mouse.move(heading.x + heading.width / 2 + 60, heading.y + heading.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  await expect(source).not.toHaveAttribute('style', presetPosition!);
  const customPosition = (await source.getAttribute('style'))!;
  async function expectCustomGraph() {
    await expect(selected).toContainText('Custom workflow');
    await expect(nodes).toHaveCount(nearSideFlow.nodes.length - 1);
    await expect(graph.locator('[data-node-id="replay"]')).toHaveCount(0);
    await expect(source).toHaveAttribute('style', customPosition);
  }
  await expectCustomGraph();

  await selectWorkflow(page, 'Full badminton');
  await expect(selected).toContainText('Full badminton');
  await expect(nodes).toHaveCount(fullBadmintonFlow.nodes.length);
  await undo.click();
  await expectCustomGraph();
  await redo.click();
  await expect(selected).toContainText('Full badminton');
  await expect(nodes).toHaveCount(fullBadmintonFlow.nodes.length);
  await expect(redo).toBeDisabled();
  await selected.press('Control+z');
  await expectCustomGraph();
  await page.reload();
  await expectCustomGraph();
  await expect(undo).toBeDisabled();

  await openWorkspace(page, preset);
  await expect(nodes).toHaveCount(preset.nodes.length);
  await undo.click();
  await expectCustomGraph();
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect(nodes).toHaveCount(preset.nodes.length);
  await undo.click();
  await expectCustomGraph();

  await importGraph(page, 'Sampling comparison.json', preset);
  await expect(selected).toContainText('Sampling comparison');
  await expect(nodes).toHaveCount(preset.nodes.length);
  await undo.click();
  await expectCustomGraph();
});

test('reports an unreadable number in the step inspector and keeps the graph value', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const inspector = page.getByRole('region', { name: 'Step inspector' });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await page.getByRole('region', { name: 'Workflow editor', exact: true }).locator('[data-node-id="samples"]')
    .getByRole('button', { name: /^Select Sample frames/ }).press('Enter');
  const period = inspector.getByRole('spinbutton', { name: 'Frame sample period (µs)' });
  const message = inspector.getByRole('alert');
  await expect(period).toHaveValue('166667');
  await expect(message).toHaveCount(0);

  await period.fill('');
  await period.press('Enter');
  await expect(message).toHaveText('Enter a number.');
  await expect(period).toHaveAttribute('aria-invalid', 'true');
  await expect(period).toHaveAccessibleDescription('Enter a number.');
  await period.pressSequentially('1e');
  await period.press('Tab');
  await expect(message).toHaveText('Enter a number.');
  await expect(undo).toBeDisabled();
  await expect(workflowButton(page)).toContainText('Near-side players');
  expect((await downloadJson(page, 'Save workspace')).graph).toEqual(nearSideFlow);

  await period.fill('250000');
  await period.press('Enter');
  await expect(message).toHaveCount(0);
  await expect(period).toHaveValue('250000');
  await expect(period).not.toHaveAttribute('aria-invalid', 'true');
  await expect(undo).toBeEnabled();
  await expect(workflowButton(page)).toContainText('Custom workflow');
  const saved: { graph: FlowGraph } = await downloadJson(page, 'Save workspace');
  expect(saved.graph.nodes.find(({ id }) => id === 'samples')?.params).toEqual({ periodUs: 250_000 });
  await expect(page.getByText('Workflow needs attention', { exact: true })).toHaveCount(0);
});

test('opening a workspace clears a rejected draft even when the selected field has the same value', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await page.locator('[data-node-id="samples"]').getByRole('button', { name: /^Select Sample frames/ }).press('Enter');
  const field = page.getByRole('spinbutton', { name: 'Frame sample period (µs)' });
  await field.fill('');
  await field.press('Enter');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await openWorkspace(page, { workspaceVersion: 1, selection: 'samples', graph: { ...nearSideFlow, id: 'another-workspace' } });
  await expect(workflowButton(page)).toContainText('Custom workflow');
  await expect(field).toHaveValue('166667');
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Enter a number.', { exact: true })).toHaveCount(0);
});

test('swaps detector algorithms in place and adds a named YOLO branch', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await selectWorkflow(page, 'Full badminton');
  const graph = page.getByRole('region', { name: 'Workflow editor', exact: true });
  const inspector = page.getByRole('region', { name: 'Step inspector' });
  const algorithm = inspector.getByRole('combobox', { name: 'Algorithm' });
  const choose = page.getByRole('combobox', { name: 'Step type' });
  const wires = graph.locator('.pipeline-wires path');
  const playerNode = graph.locator('[data-node-id="people"]');
  const shuttleNode = graph.locator('[data-node-id="shuttle"]');
  await playerNode.getByRole('button', { name: /^Select Detect players/ }).press('Enter');
  await algorithm.selectOption({ label: 'YOLO11n Pose' });
  await algorithm.press('Control+z');
  await expect(algorithm).toBeFocused();
  await expect(algorithm.locator('option:checked')).toHaveText('EfficientDet Lite0 (near-side crop)');
  await page.keyboard.press('Control+y');
  await expect(inspector.getByRole('heading', { name: 'Detect players – YOLO11n Pose' })).toBeVisible();
  await expect(playerNode).toContainText('YOLO11n Pose');
  await expect(inspector.getByLabel('frames input')).toHaveValue('samples');
  await expect(wires).toHaveCount(fullBadmintonFlow.edges.length);
  await shuttleNode.getByRole('button', { name: /^Select Detect shuttle/ }).press('Enter');
  await algorithm.selectOption({ label: 'YOLO11s shuttle' });
  await expect(shuttleNode).toContainText('YOLO11s shuttle');
  await page.reload();
  await expect(algorithm.locator('option:checked')).toHaveText('YOLO11s shuttle');
  await expect(playerNode).toContainText('YOLO11n Pose');
  await expect(wires).toHaveCount(fullBadmintonFlow.edges.length);
  await algorithm.selectOption({ label: 'Bright motion' });
  await expect(shuttleNode).toContainText('Bright motion');
  await expect(page.getByText('Workflow needs attention', { exact: true })).toHaveCount(0);

  await choose.selectOption({ label: 'Find contact candidates – YOLO pose + shuttle' });
  await page.getByRole('button', { name: 'Add step', exact: true }).click();
  await expect(algorithm.locator('option:checked')).toHaveText('YOLO pose + shuttle');
  await inspector.getByLabel('frames input').selectOption('samples');
  await algorithm.selectOption({ label: 'YOLO pose motion' });
  await expect(inspector.getByLabel('frames input')).toHaveValue('samples');
  await expect(wires).toHaveCount(fullBadmintonFlow.edges.length + 1);
  await expect(page.getByText('Workflow needs attention', { exact: true })).toHaveCount(0);
});

test('reviews a YOLO contact candidate on its source frame and swaps the algorithm on the same recording', async ({ page }) => {
  let shuttleFrame = 0;
  const requests: string[] = [];
  await page.route('**/__smartsmash/flow-yolo', (route) => {
    const { images, model } = route.request().postDataJSON() as { images: string[]; model: string };
    requests.push(model);
    const boxes = images.map(() => {
      if (model !== 'shuttle') return [];
      const sample = shuttleFrame++;
      return sample >= 3 && sample <= 7
        ? [{ x: .2 + (sample - 3) * .02, y: .5, width: .01, height: .01, score: .9 }] : [];
    });
    return route.fulfill({ json: { boxes } });
  });
  await page.goto('/rd-pipeline.html');
  await openWorkspace(page, {
    ...preset, nodes: [preset.nodes[0], { ...preset.nodes[1], params: { periodUs: 32_000, shuttlePeriodUs: 32_000 } }],
  });
  const inspector = page.getByRole('region', { name: 'Step inspector' });
  await page.getByRole('combobox', { name: 'Step type' }).selectOption({ label: 'Find contact candidates – YOLO shuttle flight' });
  await page.getByRole('button', { name: 'Add step', exact: true }).click();
  await inspector.getByLabel('frames input').selectOption('fast');
  await page.getByLabel('Frame viewer display').selectOption({ label: 'Add Results panel' });
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  const run = page.getByRole('button', { name: 'Run workflow', exact: true });
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await run.click();
  const candidates = results.getByRole('combobox', { name: 'Review candidate' });
  await expect(candidates).toBeVisible();
  expect(new Set(requests)).toEqual(new Set(['shuttle']));
  const id = await candidates.locator('option:not(:disabled)').first().getAttribute('value');
  await candidates.selectOption(id!);
  await expect(page.getByTestId('review-frame')).toHaveAttribute('data-frame-id', id!);
  await expect(page.getByText('Possible racket–shuttle contact on this frame.')).toBeVisible();

  await inspector.getByRole('combobox', { name: 'Algorithm' }).selectOption({ label: 'YOLO pose motion' });
  await run.click();
  await expect(results.getByText('No contact candidates found.')).toBeVisible();
  expect(requests).toContain('pose');
});

test('places a toolbar step below all ten replay inputs and keeps that position through redo', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const replay = page.locator('[data-node-id="replay"]');
  await expect(replay).toHaveAttribute('data-active', 'true');
  await expect(replay.locator('[data-input-port]')).toHaveCount(10);
  await page.getByLabel('Step type', { exact: true }).selectOption({ label: 'Detect players – YOLO11n Pose' });
  await page.getByRole('button', { name: 'Add step', exact: true }).click();
  const added = page.locator('[data-node-id="player-detect"]');
  await expect(added).toHaveAttribute('data-active', 'true');
  await page.getByRole('button', { name: 'Fit workflow' }).click();
  const original = (await replay.boundingBox())!;
  const next = (await added.boundingBox())!;
  expect(next.x).toBeCloseTo(original.x);
  expect(next.y).toBeGreaterThan(original.y + original.height);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(added).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  expect(await added.boundingBox()).toEqual(next);
});

test('adds the chosen step at the graph context-menu location after pan and zoom', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await openWorkspace(page, { workspaceVersion: 1, graph: preset, viewport: { x: -40, y: 30, scale: .5 } });
  const canvas = page.getByRole('group', { name: 'Workflow canvas' });
  const menu = page.getByRole('menu', { name: 'Add step' });
  await canvas.press('Shift+F10');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(canvas).toBeFocused();
  const bounds = (await canvas.boundingBox())!;
  const clientX = Math.round(bounds.x + 200);
  const clientY = Math.round(bounds.y + 120);
  await page.mouse.click(clientX, clientY, { button: 'right' });
  const choices = page.getByLabel('Step type', { exact: true }).locator('option[value]:not([value=""])');
  await expect(menu.getByRole('menuitem')).toHaveText(await choices.allTextContents());
  await menu.getByRole('menuitem', { name: 'Detect players – YOLO11n Pose', exact: true }).click();
  await expect(menu).toBeHidden();
  const added = canvas.locator('[data-node-id="player-detect"]');
  await expect(added).toHaveAttribute('data-active', 'true');
  await expect(added.getByRole('button', { name: /^Select Detect players – YOLO11n Pose/ })).toBeVisible();
  const saved = await downloadJson(page, 'Save workspace');
  expect(saved.positions['player-detect'].x).toBeCloseTo((clientX - bounds.x + 40) / .5);
  expect(saved.positions['player-detect'].y).toBeCloseTo((clientY - bounds.y - 30) / .5);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(added).toHaveCount(0);
});

test('deletes the clicked step and its wires, restores both on undo, and keeps the last step', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await openWorkspace(page, preset);
  const canvas = page.getByRole('group', { name: 'Workflow canvas' });
  const nodes = canvas.locator('[data-node-id]');
  const fast = canvas.locator('[data-node-id="fast"]');
  const heading = fast.getByRole('button', { name: /^Select / });
  const wires = canvas.locator('.pipeline-wires path');
  await heading.click();
  await page.getByLabel('Frame sample period (µs)').press('Delete');
  await expect(nodes).toHaveCount(3);
  await heading.click();
  await page.keyboard.down('Delete');
  await page.keyboard.down('Delete');
  await page.keyboard.up('Delete');
  await expect(fast).toHaveCount(0);
  await expect(nodes).toHaveCount(2);
  await expect(wires).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(fast).toBeVisible();
  await expect(wires).toHaveCount(1);
  await openWorkspace(page, { ...preset, nodes: [preset.nodes[0]], edges: [] });
  await canvas.getByRole('button', { name: /^Select Open recording/ }).click();
  await page.keyboard.press('Delete');
  await expect(nodes).toHaveCount(1);
  // The skipped deletion adds no undo step. Undo still restores the workspace that the file replaced.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(nodes).toHaveCount(3);
  await expect(fast).toBeVisible();
  await expect(wires).toHaveCount(1);
});

test('shows and edits graph connections before loading a recording, then runs the saved workspace', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await expect(page).toHaveTitle('SmartFlow · SmartSmash');
  await expect(page.getByRole('heading', { level: 1, name: 'SmartFlow', exact: true })).toBeVisible();
  const graph = page.getByRole('region', { name: 'Workflow editor', exact: true });
  const run = page.getByRole('button', { name: 'Run workflow', exact: true });
  const wires = graph.locator('.pipeline-wires path');
  await expect(wires).toHaveCount(nearSideFlow.edges.length);
  await expect(graph.locator('.pipeline-wires .is-selected').first()).toBeVisible();
  await expect(graph.getByRole('button', { name: 'samples source input (recording@1)', exact: true })).toHaveAttribute('data-connected', 'true');
  await expect(run).toBeDisabled();
  await openWorkspace(page, { workspaceVersion: 2 });
  await expect(page.getByRole('alert')).toHaveText('Unsupported SmartFlow workspace version.');
  await openWorkspace(page, preset);
  await expect(wires).toHaveCount(1);
  const diagnostics = page.getByText('Workflow needs attention', { exact: true });
  await expect(diagnostics).toBeVisible();
  const slowInput = page.locator('[data-port-node="slow"][data-input-port="source"]');
  const sourceOutput = page.locator('[data-port-node="source"][data-output-port="source"]');
  await expect(slowInput).toHaveAttribute('data-connected', 'false');
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: 'Fit workflow', exact: true }).click();
  const start = (await sourceOutput.boundingBox())!;
  const end = (await slowInput.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(slowInput).toHaveAttribute('data-connected', 'true');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(slowInput).toHaveAttribute('data-connected', 'false');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(slowInput).toHaveAttribute('data-connected', 'true');
  await expect(wires).toHaveCount(2);
  await expect(diagnostics).toHaveCount(0);
  await expect(run).toBeDisabled();

  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  const frame = page.getByTestId('review-frame');
  await expect(frame).toHaveAttribute('data-frame-id', /:\d+$/);
  const frameId = await frame.getAttribute('data-frame-id');
  await expect(slowInput).toHaveAttribute('data-connected', 'true');
  await expect(run).toBeEnabled();

  const slowNode = graph.locator('[data-node-id="slow"]');
  const previousPosition = await slowNode.getAttribute('style');
  const heading = (await slowNode.getByRole('button', { name: 'Select Sample frames – Timed frame sampling (slow)', exact: true }).boundingBox())!;
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await page.mouse.down();
  await page.mouse.move(heading.x + heading.width / 2 - 20, heading.y + heading.height / 2 + 20, { steps: 6 });
  await page.mouse.up();
  await expect(slowNode).not.toHaveAttribute('style', previousPosition!);

  const saved = await downloadJson(page, 'Save workspace');
  expect(saved).toMatchObject({ workspaceVersion: 1, graph: { edges: [...preset.edges,
    { from: { node: 'source', port: 'source' }, to: { node: 'slow', port: 'source' } },
  ] } });
  expect(saved.positions.slow).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  await openWorkspace(page, preset);
  await expect(run).toBeDisabled();
  await openWorkspace(page, saved);
  await expect(run).toBeEnabled();
  expect(await slowNode.evaluate((node: HTMLElement) => ({
    x: Number.parseFloat(node.style.left), y: Number.parseFloat(node.style.top),
  }))).toEqual(saved.positions.slow);
  await run.click();

  const fast = page.getByRole('button', { name: 'Select Sample frames – Timed frame sampling (fast) in run', exact: true });
  const slow = page.getByRole('button', { name: 'Select Sample frames – Timed frame sampling (slow) in run', exact: true });
  await expect(graph.locator('[data-node-id="slow"]')).toHaveAttribute('data-status', 'complete');
  await slow.click();
  await expect(slow).toHaveAttribute('aria-pressed', 'true');
  await expect(graph.locator('[data-node-id="slow"]')).toHaveAttribute('data-active', 'true');
  await fast.click();
  await expect(graph.locator('[data-node-id="fast"]')).toHaveAttribute('data-active', 'true');
  await expect(frame).toHaveAttribute('data-frame-id', frameId!);

  const trace = await downloadJson(page, 'Export diagnostics');
  const nodes: FlowRun['nodes'] = trace.nodes;
  expect(nodes.map(({ id }) => id)).toEqual(['source', 'fast', 'slow']);
  const [record, first, second] = nodes;
  expect(first.readyMs).toBeGreaterThanOrEqual(record.finishedMs!);
  expect(second.startedMs).toBeGreaterThanOrEqual(first.finishedMs!);
  expect(first.artifactKey).not.toBe(second.artifactKey);

  await run.click();
  await expect(graph.locator('[data-node-id="slow"]')).toHaveAttribute('data-status', 'reused');
  const cached = await downloadJson(page, 'Export diagnostics');
  expect((cached.nodes as FlowRun['nodes']).every((node) => node.status === 'reused' && node.startedMs === undefined)).toBe(true);

  await page.goto('/');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(noCourt);
  await expect(page.getByRole('heading', { name: 'Automatic court analysis' })).toBeVisible();
  await expect(page.getByText('Court unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run workflow', exact: true })).toHaveCount(0);
});
