import { chromium, expect, test, type Page } from '@playwright/test';

const storageKey = 'smartsmash.smartflow.workspace';

async function graphView(page: Page) {
  const graph = page.getByRole('region', { name: 'Pipeline graph', exact: true });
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
    const canvas = page.getByRole('group', { name: 'Graph canvas' });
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
    await expect(reopened.getByRole('button', { name: 'Run analysis', exact: true })).toBeDisabled();
  } finally {
    await context.close();
  }
});

test('recovers from an unreadable saved workspace and remembers the next edit', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await page.evaluate((key) => localStorage.setItem(key, '{'), storageKey);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not restore the last workspace');
  await expect(page.getByRole('group', { name: 'Graph canvas' })).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.pipeline-canvas-tools output')).toHaveText('90%');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('replaces, adds and closes dock panels and restores an older Results layout', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await expect(page.getByRole('button', { name: 'Results', exact: true })).toHaveCount(0);
  const panelDisplay = page.getByLabel('Pipeline graph display', { exact: true });
  await page.getByLabel('Step inspector display').selectOption({ label: 'Results' });
  await expect(page.getByLabel('Step inspector display')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toHaveCSS('grid-area', 'inspector-slot');
  await panelDisplay.selectOption({ label: 'Add Step inspector panel' });
  await expect(panelDisplay.locator('optgroup[label="Open alongside"]')).toHaveCount(0);
  await page.getByLabel('Close Results panel').click();
  await page.reload();
  await expect(page.getByLabel('Step inspector display')).toHaveValue('inspector');
  await expect(page.getByLabel('Results display')).toHaveCount(0);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), storageKey);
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
  await page.getByRole('group', { name: 'Graph canvas' }).press('ArrowRight');
  const expected = await graphView(page);
  expect(expected.transform).toBe('matrix(2, 0, 0, 2, -20045, 0)');
  await page.reload();
  await expect(source).toHaveCSS('left', '10040px');
  expect(await graphView(page)).toEqual(expected);
});
