import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const graph = {
  schemaVersion: 2, id: 'alternate-sampling',
  nodes: [
    { id: 'source', stepType: { id: 'recording.input', version: 1 }, algorithm: { id: 'local-avc', version: 1 }, params: {} },
    { id: 'samples', stepType: { id: 'frames.plan', version: 1 }, algorithm: { id: 'court-and-player-samples', version: 1 },
      params: { periodUs: 300_000 } },
  ],
  edges: [{ from: { node: 'source', port: 'source' }, to: { node: 'samples', port: 'source' } }],
};

async function open(page: Page, input: unknown) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Analysis workflow/ }).click();
  await page.getByRole('menuitem', { name: 'Import workflow JSON…' }).click();
  await (await chooser).setFiles({ name: 'Windows.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(input)) });
}

async function download(page: Page, command: string, workflow = false) {
  await page.getByRole('button', { name: workflow ? /^Analysis workflow/ : /^File$/ }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: command, exact: true }).click();
  return JSON.parse(await readFile(await (await pending).path(), 'utf8'));
}

test('requires a connected workflow for either Sandbox export but still saves editable browser drafts', { tag: '@smoke' }, async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  await open(page, graph);
  await page.locator('[data-node-id="samples"]').getByRole('button', { name: /^Select / }).click();
  const source = page.getByLabel('source input', { exact: true });
  await source.selectOption('');
  await expect(page.getByText('Missing required input samples.source.')).toBeVisible();
  for (const [menu, item] of [[/^File$/, 'Export Sandbox workspace'], [/^Analysis workflow/, 'Export Sandbox graph']] as const) {
    await page.getByRole('button', { name: menu }).click();
    await expect.soft(page.getByRole('menuitem', { name: item })).toBeDisabled();
    await page.keyboard.press('Escape');
  }
  await expect(page.getByText(/before exporting to Sandbox/)).toBeVisible();
  expect((await download(page, 'Save workspace')).graph).toMatchObject({ schemaVersion: 1, edges: [] });
  await source.selectOption('source');
  await expect(page.getByText(/before exporting to Sandbox/)).toHaveCount(0);
  const repaired = await download(page, 'Export Sandbox graph', true);
  expect(repaired).toEqual(graph);
  await open(page, repaired);
  const workspace = await download(page, 'Export Sandbox workspace');
  expect(workspace.graph).toEqual(graph);
  await open(page, workspace);
  await page.reload();
  expect(await download(page, 'Export Sandbox workspace')).toEqual(workspace);
});

test('retains the active graph, library and settled samples after rejected wiring, then reruns both timelines', async ({ page }) => {
  const pair = { ...graph, nodes: [...graph.nodes, { ...graph.nodes[1], id: 'slow', params: { periodUs: 700_000 } }],
    edges: [...graph.edges, { from: graph.edges[0].from, to: { node: 'slow', port: 'source' } }] };
  const workspace = { workspaceVersion: 1, graph: pair };
  await page.goto('/rd-pipeline.html');
  await open(page, workspace);
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(
    fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url)));
  const run = page.getByRole('button', { name: 'Run workflow' });
  const completed = page.getByText('Workflow complete.', { exact: true });
  await run.click();
  await expect(completed).toBeVisible();
  const control = await download(page, 'Export diagnostics');
  const original = await download(page, 'Export Sandbox workspace');
  const samples = (trace: typeof control) => ['samples', 'slow'].map((id) =>
    trace.artifacts.find((item: { nodeId: string }) => item.nodeId === id).outcome.value.players);
  const [fast, slow] = samples(control);
  expect(slow.length).toBeGreaterThan(0);
  expect(fast.length).toBeGreaterThan(slow.length);
  await open(page, { ...workspace, graph: { ...pair, edges: graph.edges } });
  await expect(page.getByRole('alert')).toContainText('Missing required input slow.source.');
  await expect(completed).toBeVisible();
  expect(await download(page, 'Export diagnostics')).toEqual(control);
  expect(await download(page, 'Export Sandbox workspace')).toEqual(original);
  await page.getByRole('button', { name: /^Analysis workflow/ }).click();
  const saved = page.getByRole('group', { name: 'Saved workflows' }).getByRole('menuitemradio');
  await expect(saved).toHaveCount(1);
  await expect(saved).toBeChecked();
  await page.keyboard.press('Escape');
  await open(page, workspace);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await run.click();
  await expect(completed).toBeVisible();
  expect(samples(await download(page, 'Export diagnostics'))).toEqual([fast, slow]);
});

test('opens a Sandbox workspace, edits a setting and exports the Windows layout from the keyboard', async ({ page }) => {
  const workspace = { workspaceVersion: 1, graph, positions: { source: { x: 45, y: 112, color: 'blue' }, samples: { x: 430, y: 12 } },
    viewport: { x: 45, y: -7, scale: .8, grid: false }, panels: ['graph', 'inspector', 'viewer', 'gantt'], row: 61, column: 47, selection: 'samples' };
  await page.goto('/rd-pipeline.html');
  await open(page, workspace);
  const period = page.getByRole('spinbutton', { name: 'Frame sample period (µs)' });
  await expect(period).toHaveValue('300000');
  await period.fill('450000');
  await period.press('Enter');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(period).toHaveValue('300000');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(period).toHaveValue('450000');
  await page.reload();
  await expect(period).toHaveValue('450000');
  const file = page.getByRole('button', { name: 'File', exact: true });
  await file.press('ArrowDown');
  // The popover's toggle handler moves focus after the menu becomes visible.
  await expect(page.getByRole('menuitem', { name: 'Open recording…' })).toBeFocused();
  await page.keyboard.press('End');
  const save = page.getByRole('menuitem', { name: 'Export Sandbox workspace' });
  await expect(save).toBeFocused();
  const pending = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const exported = await pending;
  expect(exported.suggestedFilename()).toBe('alternate-sampling.sandbox.workspace.json');
  const native = JSON.parse(await readFile(await exported.path(), 'utf8'));
  expect(native).toEqual({ ...workspace, graph: { ...graph, nodes: [graph.nodes[0], { ...graph.nodes[1], params: { periodUs: 450_000 } }] } });
  await expect(file).toBeFocused();

  const source = page.locator('[data-node-id="source"]').getByRole('button', { name: /^Select / });
  const box = (await source.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 24, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const moved = await download(page, 'Export Sandbox workspace');
  expect.soft(moved.positions.source).toEqual({ x: 95, y: 142, color: 'blue' });
  expect(moved.viewport).toMatchObject({ scale: .96, grid: false });
});

test('rejects unsupported native methods without replacing a workflow, then accepts a valid graph', async ({ page }) => {
  await page.goto('/rd-pipeline.html');
  const trigger = page.getByRole('button', { name: /^Analysis workflow/ });
  await open(page, { ...graph, nodes: [{ ...graph.nodes[0], algorithm: { id: 'desktop-only', version: 1 } }, graph.nodes[1]] });
  await expect(page.getByRole('alert')).toContainText('unsupported algorithm desktop-only@1');
  await expect(trigger).toContainText('Near-side players');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await open(page, graph);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(trigger).toContainText('Windows');
  await trigger.click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export Sandbox graph' }).click();
  expect(JSON.parse(await readFile(await (await pending).path(), 'utf8'))).toEqual(graph);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(trigger).toContainText('Near-side players');
});
