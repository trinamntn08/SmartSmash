import { chromium, expect, test, type Page } from '@playwright/test';
import { nearSideFlow } from '../../src/analysis/badminton';
import type { WorkspaceDocument } from '../../src/rd-pipeline/workspace-document';

const storageKey = 'smartsmash.smartflow.workspace';

function savedWorkspace(page: Page): Promise<WorkspaceDocument | null> {
  return page.evaluate((sharedKey) => {
    const shared = JSON.parse(localStorage.getItem(sharedKey) ?? 'null');
    const prefix = sharedKey + '.';
    const other = Object.keys(localStorage).filter((key) => key.startsWith(prefix)).sort().at(-1);
    return other && other.slice(prefix.length) > (shared?.autosaveRevision ?? '') ? JSON.parse(localStorage.getItem(other)!) : shared;
  }, storageKey);
}

async function graphView(page: Page) {
  const graph = page.getByRole('region', { name: 'Workflow editor', exact: true });
  return {
    nodes: await graph.locator('[data-node-id]').evaluateAll((nodes) => nodes.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { id: node.getAttribute('data-node-id'), x, y, width, height };
    })),
    transform: await graph.locator('.pipeline-world').evaluate((world) => getComputedStyle(world).transform),
    wires: await graph.locator('.pipeline-wires path').evaluateAll((wires) => wires.map((wire) => wire.getAttribute('d'))),
  };
}

test('restores the arranged graph at 53% after closing and reopening Chrome', async ({ baseURL }, testInfo) => {
  const launch = () => chromium.launchPersistentContext(testInfo.outputPath('smartflow-profile'), {
    channel: 'chrome', baseURL, viewport: { width: 1440, height: 940 },
  });
  let context = await launch();
  try {
    const page = context.pages()[0];
    await page.goto('/rd-pipeline.html');
    const canvas = page.getByRole('group', { name: 'Workflow canvas' });
    const heading = page.getByRole('button', { name: 'Select Open recording – Local H.264 (recording)', exact: true });
    const box = (await heading.boundingBox())!;
    const before = await graphView(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40);
    await page.mouse.up();
    expect((await graphView(page)).nodes[0].x).toBe(before.nodes[0].x + 60);
    await canvas.hover();
    for (const zoom of ['67%', '60%', '53%']) {
      await page.mouse.wheel(0, 100);
      await expect(page.locator('.pipeline-canvas-tools output')).toHaveText(zoom);
    }
    await canvas.press('ArrowDown');
    await canvas.press('ArrowLeft');
    await page.getByRole('separator', { name: 'Resize columns' }).press('ArrowRight');
    await page.getByRole('separator', { name: 'Resize rows' }).press('ArrowUp');
    await page.getByLabel('Frame viewer display').selectOption('inspector');
    const expected = await graphView(page);
    // Closing Chrome through Playwright may skip the pagehide of a normal window close, so wait for the delayed save.
    await expect.poll(async () => (await savedWorkspace(page))?.panels[1]).toBe('inspector');
    await context.close();
    context = await launch();
    const reopened = context.pages()[0];
    await reopened.goto('/rd-pipeline.html');
    await expect(reopened.getByRole('heading', { name: 'SmartFlow', exact: true })).toBeVisible();
    await expect(reopened.locator('.pipeline-canvas-tools output')).toHaveText('53%');
    expect(await graphView(reopened)).toEqual(expected);
    await expect(reopened.getByRole('button', { name: 'Select Open recording – Local H.264 (recording)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(reopened.getByRole('region', { name: 'Step inspector' })).toHaveCSS('grid-area', 'viewer-slot');
    await expect(reopened.getByRole('separator', { name: 'Resize columns' })).toHaveAttribute('aria-valuenow', '59');
    await expect(reopened.getByRole('separator', { name: 'Resize rows' })).toHaveAttribute('aria-valuenow', '60');
    await expect(reopened.getByRole('button', { name: 'Run workflow', exact: true })).toBeDisabled();
  } finally {
    await context.close();
  }
});

test('recovers from an unreadable saved workspace and remembers the next edit', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await page.evaluate((key) => localStorage.setItem(key, '{'), storageKey);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not restore the last workspace');
  await expect(page.getByRole('group', { name: 'Workflow canvas' })).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.pipeline-canvas-tools output')).toHaveText('90%');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('saves a canvas pan once when the drag ends and keeps a change made just before reload', async ({ page }) => {
  await page.addInitScript((key) => {
    const saves: string[] = [];
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, name: string, value: string) {
      if (name === key || name.startsWith(key + '.')) saves.push(value);
      setItem.call(this, name, value);
    };
    Object.assign(window, { workspaceSaves: saves });
  }, storageKey);
  await page.goto('/rd-pipeline.html');
  const canvas = page.getByRole('group', { name: 'Workflow canvas' });
  const world = canvas.locator('.pipeline-world');
  const saves = () => page.evaluate(() => (window as unknown as { workspaceSaves: string[] }).workspaceSaves);
  const box = (await canvas.boundingBox())!;
  // The lower-left corner of the canvas is clear of the preset's nodes.
  const start = { x: Math.round(box.x) + 40, y: Math.round(box.y + box.height) - 40 };
  const drag = async () => {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 120, start.y - 80, { steps: 12 });
    await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 128, -68)');
  };
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 8, 12)');

  await drag();
  await page.keyboard.press('Escape');
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 8, 12)');
  await page.mouse.up();
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 8, 12)');

  await drag();
  expect(await saves()).toEqual([]);
  await page.mouse.up();
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 128, -68)');
  await expect.poll(saves).toHaveLength(1);
  expect(JSON.parse((await saves())[0]).viewport).toEqual({ x: 128, y: -68, scale: .75 });

  await canvas.press('ArrowLeft');
  await page.reload();
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 173, -68)');
});

test('keeps an arrow-key pan made during a drag after releasing the pointer', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const canvas = page.getByRole('group', { name: 'Workflow canvas' });
  const world = canvas.locator('.pipeline-world');
  const box = (await canvas.boundingBox())!;
  const x = Math.round(box.x) + 40;
  const y = Math.round(box.y + box.height) - 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y - 80);
  await page.keyboard.press('ArrowLeft');
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 173, -68)');
  await page.mouse.up();
  await page.reload();
  await expect(world).toHaveCSS('transform', 'matrix(0.75, 0, 0, 0.75, 173, -68)');
});

test('keeps the later graph edit when an older window flushes its pending zoom', async ({ page, context }) => {
  // Hold this window's debounce until reload so action timing cannot decide which write wins.
  await page.addInitScript(() => {
    const timers: Window = window;
    const schedule = timers.setTimeout.bind(timers);
    timers.setTimeout = (handler, delay, ...args) => schedule(handler, delay === 300 ? 60_000 : delay, ...args);
  });
  await page.goto('/rd-pipeline.html');
  const legacy = JSON.stringify({ workspaceVersion: 1, graph: nearSideFlow, selection: 'replay', viewport: { x: 4, y: 8, scale: 1 } });
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), { key: storageKey, value: legacy });
  await page.reload();
  const newer = await context.newPage();
  await newer.goto('/rd-pipeline.html');
  await expect(newer.locator('.pipeline-canvas-tools output')).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.locator('.pipeline-canvas-tools output')).toHaveText('120%');
  await newer.getByRole('button', { name: 'Remove step', exact: true }).click();
  await expect.poll(async () => (await savedWorkspace(newer))?.graph.nodes.length).toBe(nearSideFlow.nodes.length - 1);
  await newer.close();
  await page.reload();
  await expect(page.locator('[data-node-id]')).toHaveCount(nearSideFlow.nodes.length - 1);
  await expect(page.locator('[data-node-id="replay"]')).toHaveCount(0);
  await expect(page.locator('.pipeline-canvas-tools output')).toHaveText('100%');
  // The next edit consolidates the separate record into the shared slot.
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.reload();
  await expect(page.locator('.pipeline-canvas-tools output')).toHaveText('120%');
  expect(await page.evaluate((prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix)).length, storageKey)).toBe(1);
});

test('replaces a nearly full saved workspace in place on both delayed save and reload', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(async () => (await savedWorkspace(page))?.graph.nodes.length).toBe(nearSideFlow.nodes.length);
  // Leave enough space for a revision stamp but not a second copy of this graph.
  await page.evaluate(() => {
    let low = 0;
    let high = 6 * 1024 * 1024;
    while (low < high) {
      const size = Math.ceil((low + high) / 2);
      try { localStorage.setItem('test-fixture', 'x'.repeat(size)); low = size; }
      catch { high = size - 1; }
    }
    localStorage.setItem('test-fixture', 'x'.repeat(Math.max(0, low - 128)));
  });
  const remove = page.getByRole('button', { name: 'Remove step', exact: true });
  await remove.click();
  await expect.poll(async () => (await savedWorkspace(page))?.graph.nodes.length).toBe(nearSideFlow.nodes.length - 1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await remove.click();
  await page.reload();
  await expect(page.locator('[data-node-id]')).toHaveCount(nearSideFlow.nodes.length - 2);
});

test('replaces, adds and closes dock panels and restores an older Results layout', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await expect(page.getByRole('button', { name: 'Results', exact: true })).toHaveCount(0);
  const panelDisplay = page.getByLabel('Workflow editor display', { exact: true });
  await page.getByLabel('Step inspector display').selectOption({ label: 'Results' });
  await expect(page.getByLabel('Step inspector display')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toHaveCSS('grid-area', 'inspector-slot');
  await panelDisplay.selectOption({ label: 'Add Step inspector panel' });
  await expect(panelDisplay.locator('optgroup[label="Open alongside"]')).toHaveCount(0);
  await page.getByLabel('Close Results panel').click();
  await page.reload();
  await expect(page.getByLabel('Step inspector display')).toHaveValue('inspector');
  await expect(page.getByLabel('Results display')).toHaveCount(0);
  const saved = await savedWorkspace(page);
  await page.getByLabel('Workspace JSON').setInputFiles({
    name: 'previous-results.workspace.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...saved, layout: 'results' })),
  });
  await expect(page.getByLabel('Results display')).toHaveValue('results');
  await expect(page.getByLabel('Frame viewer display')).toHaveValue('viewer');
  await expect(panelDisplay.locator('optgroup[label="Open alongside"]')).toHaveCount(0);
});

test('preserves canvas movement beyond the bounds applied to imported files', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const workspace = {
    workspaceVersion: 1,
    graph: {
      schemaVersion: 1, id: 'far-canvas',
      nodes: [{ id: 'source', contract: { id: 'recording.input', version: 1 }, algorithm: { id: 'local-avc', version: 1 }, params: {} }],
      edges: [],
    },
    positions: { source: { x: 12000, y: 30 } }, viewport: { x: -25000, y: 0, scale: 2 },
  };
  await page.getByLabel('Workspace JSON').setInputFiles({
    name: 'large-canvas.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(workspace)),
  });
  const source = page.locator('[data-node-id="source"]');
  await expect(source).toHaveCSS('left', '10000px');
  const heading = (await source.getByRole('button', { name: 'Select Open recording – Local H.264 (source)', exact: true }).boundingBox())!;
  await page.mouse.move(heading.x + 30, heading.y + 30);
  await page.mouse.down();
  await page.mouse.move(heading.x + 110, heading.y + 30);
  await page.mouse.up();
  await expect(source).toHaveCSS('left', '10040px');
  await page.getByRole('group', { name: 'Workflow canvas' }).press('ArrowRight');
  const expected = await graphView(page);
  expect(expected.transform).toBe('matrix(2, 0, 0, 2, -20045, 0)');
  await page.reload();
  await expect(source).toHaveCSS('left', '10040px');
  expect(await graphView(page)).toEqual(expected);
});
