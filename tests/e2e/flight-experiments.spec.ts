import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { fullBadmintonFlow, type BadmintonStageHost } from '../../src/analysis/badminton';

const recording = fileURLToPath(new URL('../../.tmp/browser-fixtures/fragmented-avc.mp4', import.meta.url));

function controlledShuttle(): Partial<BadmintonStageHost> {
  return {
    async fitCourt() {
      return { status: 'detected', corners: [{ x: 65, y: 310 }, { x: 580, y: 310 }, { x: 510, y: 105 }, { x: 145, y: 105 }], lines: [] };
    },
    async detectShuttle(_court, frames) {
      return { status: 'ok', value: frames.map(({ id, presentationUs }, i) => ({
        frameId: id, timeUs: presentationUs, offset: { x: 0, y: 0 }, cutBefore: i === 12,
        candidates: i === 7 ? [] : [{ point: { x: 104 + 6 * i, y: 115 }, strength: 116 }],
      })) };
    },
    async detectTemporalShuttle() {
      return { status: 'unsupported-input', reason: 'Weights unavailable in offline test.' };
    },
    async detectYoloShuttle() {
      return { status: 'unsupported-input', reason: 'Weights unavailable in offline test.' };
    },
  };
}

function controlledGravity(): Partial<BadmintonStageHost> {
  // Synthetic 640 × 360 camera with a known ballistic path, independent of the fit.
  const project = (x: number, y: number, z: number) => {
    const c = Math.cos(0.24), s = Math.sin(0.24);
    const scale = 386 / (c * (y + 7) + s * (4 - z));
    return { x: 320 + scale * (x - 3.05), y: 180 + scale * (c * (4 - z) - s * (y + 7)) };
  };
  return {
    async fitCourt() {
      return { status: 'detected', lines: [],
        corners: [project(0,0,0), project(6.1,0,0), project(6.1,13.4,0), project(0,13.4,0)] };
    },
    async detectShuttle(_court, frames) {
      return { status: 'ok', value: frames.map(({ id, presentationUs }) => {
        const t = presentationUs / 1e6;
        const point = project(2.4, 1.1 + 36 * t, 3 - 4.7 * t - 4.905 * t * t);
        return { frameId: id, timeUs: presentationUs, offset: { x: 0, y: 0 }, cutBefore: false,
          candidates: t <= 0.3 ? [{ point, strength: 116 }] : [] };
      }) };
    },
    trackShuttle(samples) {
      return samples.map(sample => ({ ...sample, point: sample.candidates[0]?.point ?? null, segment: 1 }));
    },
  };
}

async function openSmartFlow(page: Page, fixture = controlledShuttle) {
  await page.route(/\/src\/analysis\/flow\/browser\/services\.ts(?:\?t=\d+)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `import { openBrowserStageHost as realHost } from '/src/analysis/flow/browser/services.ts?original';
      export function openBrowserStageHost(media) { return { ...realHost(media), ...(${fixture.toString()})() }; }`,
  }));
  await page.goto('/rd-pipeline.html');
}

test('SmartFlow compares measured coverage and inspects exact shuttle observations across gaps', async ({ page }) => {
  await openSmartFlow(page);
  const ids = ['recording', 'samples', 'court', 'shuttle', 'flight'];
  const graph = {
    ...fullBadmintonFlow, id: 'inspect-shuttle',
    nodes: fullBadmintonFlow.nodes.filter(node => ids.includes(node.id)),
    edges: fullBadmintonFlow.edges.filter(edge => ids.includes(edge.from.node) && ids.includes(edge.to.node)),
  };
  await page.getByLabel('Workflow JSON', { exact: true }).setInputFiles({
    name: 'inspect-shuttle.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)),
  });
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
  await expect(page.getByText('Workflow complete.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Select Track shuttle .*\(flight\) in run/ }).press('Enter');
  await expect(page.getByRole('img', { name: '1 shuttle candidate and tracked shuttle' })).toBeVisible();
  const details = page.getByRole('button', { name: 'Inspect flight' });
  await expect(details).toBeVisible();
  await details.press('Enter');
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await expect(results.getByRole('heading', { name: 'Shuttle evidence' })).toBeVisible();
  await expect(results.getByRole('checkbox', { name: 'Show trajectory' })).toBeFocused();
  await expect(results.getByText('104.0, 115.0 px', { exact: true })).toBeVisible();
  await expect(results.getByRole('img', { name: 'Magnified shuttle' })).toBeVisible();
  await expect(results.getByRole('table', { name: 'Experiment comparison' })).toContainText('Bright motion');
  await expect(results.getByRole('table', { name: 'Experiment comparison' })).toContainText('Observed flight paths');
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('7');
  await field.press('Enter');
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toBeVisible();
  await page.getByRole('button', { name: 'Next sample', exact: true }).click();
  await expect(results.getByText('No observed shuttle on this sample.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toHaveCount(0);
  await expect(results.getByRole('img', { name: 'Magnified shuttle' })).toHaveCount(0);
  await results.getByRole('button', { name: 'Next observation' }).press('Enter');
  await expect(field).toHaveValue('9');
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toHaveCount(0);
  await results.getByRole('button', { name: 'Previous observation' }).press('Enter');
  await expect(field).toHaveValue('7');
  await results.getByRole('checkbox', { name: 'Show trajectory' }).uncheck();
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toHaveCount(0);
});

test('SmartFlow selects the laboratory presets and reopens a changed tracker with its wires', async ({ page }) => {
  await openSmartFlow(page);
  const menu = page.getByRole('button', { name: /^Analysis workflow/ });
  const graph = page.getByRole('region', { name: 'Workflow editor', exact: true });
  await menu.click();
  await page.getByRole('menuitemradio', { name: 'Shuttle comparison' }).press('Enter');
  await expect(menu).toContainText('Shuttle comparison');
  await expect(graph.locator('[data-node-id="bright-motion-kalman"]')).toContainText('Kalman association');
  await menu.click();
  await page.getByRole('menuitemradio', { name: 'Flight laboratory' }).press('Enter');
  await expect(menu).toContainText('Flight laboratory');
  const tracker = graph.locator('[data-node-id="flight"]');
  const wires = graph.locator('.pipeline-wires path');
  await tracker.getByRole('button', { name: /^Select Track shuttle/ }).press('Enter');
  const count = await wires.count();
  expect(count).toBeGreaterThan(0);
  const algorithm = page.getByRole('region', { name: 'Step inspector' }).getByRole('combobox', { name: 'Algorithm' });
  await algorithm.selectOption({ label: 'Observed flight paths' });
  await expect(menu).toContainText('Custom workflow');
  await algorithm.press('Control+z');
  await expect(algorithm).toBeFocused();
  await expect(menu).toContainText('Flight laboratory');
  await page.keyboard.press('Control+y');
  await page.reload();
  await expect(algorithm.locator('option:checked')).toHaveText('Observed flight paths');
  await expect(wires).toHaveCount(count);
});

test('SmartFlow shows camera fit, modeled flight and speed only in research inspection', async ({ page }) => {
  await openSmartFlow(page, controlledGravity);
  const ids = ['recording', 'samples', 'court', 'shuttle', 'flight'];
  const graph = {
    ...fullBadmintonFlow, id: 'synthetic-gravity',
    nodes: [...fullBadmintonFlow.nodes.filter(node => ids.includes(node.id)),
      { id: 'fit', contract: { id: 'flight.fit', version: 1 }, algorithm: { id: 'gravity', version: 1 }, params: {} }],
    edges: [...fullBadmintonFlow.edges.filter(edge => ids.includes(edge.from.node) && ids.includes(edge.to.node)),
      { from: { node: 'court', port: 'fit' }, to: { node: 'fit', port: 'court' } },
      { from: { node: 'flight', port: 'tracks' }, to: { node: 'fit', port: 'flight' } }],
  };
  await page.getByLabel('Workflow JSON', { exact: true }).setInputFiles({
    name: 'synthetic-gravity.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)),
  });
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
  await expect(page.getByText('Workflow complete.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Select Reconstruct flight .*in run/ }).press('Enter');
  await page.getByRole('button', { name: 'Inspect flight' }).click();
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('5');
  await field.press('Enter');
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await expect(results.getByText(/Research only/)).toBeVisible();
  await expect(results.getByText('Camera residual')).toBeVisible();
  await expect(results.getByRole('img', { name: /Modeled speed/ })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Modeled flight' })).toBeVisible();
});

test('SmartFlow exports per-branch gap counts, keeping predictions separate from observations', async ({ page }) => {
  await openSmartFlow(page);
  await page.getByRole('button', { name: /^Analysis workflow/ }).click();
  await page.getByRole('menuitemradio', { name: 'Shuttle comparison' }).click();
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
  await page.getByRole('button', { name: /Select Track shuttle .*bright-motion-kalman.*in run/ }).press('Enter');
  await page.getByRole('button', { name: 'Inspect flight' }).click();
  const results = page.getByRole('region', { name: 'Results', exact: true });
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('8');
  await field.press('Enter');
  await expect(page.getByRole('img', { name: 'Predicted position' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toHaveCount(0);
  await expect(results.getByText('Predicted', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await results.getByRole('button', { name: 'Export comparison' }).click();
  const output = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(output.rows).toContainEqual(expect.objectContaining({
    id: 'bright-motion-kalman', coverage: expect.objectContaining({ missing: expect.any(Number), predictedOnly: 1 }),
  }));
  expect(JSON.stringify(output)).not.toContain('fragmented-avc.mp4');
});

test('SmartFlow marks a rejected candidate at a cut without implying an observation', async ({ page }) => {
  await openSmartFlow(page);
  await page.getByRole('button', { name: /^Analysis workflow/ }).click();
  await page.getByRole('menuitemradio', { name: 'Shuttle comparison' }).click();
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click();
  await page.getByRole('button', { name: /Select Track shuttle .*bright-motion-kalman.*in run/ }).press('Enter');
  await page.getByRole('button', { name: 'Inspect flight' }).click();
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('13');
  await field.press('Enter');
  const results = page.getByRole('region', { name: 'Results', exact: true });
  await expect(results.getByText('Camera cut.')).toBeVisible();
  await expect(results.getByRole('img', { name: 'Magnified shuttle' })).toHaveCount(0);
  await expect(results.getByRole('img', { name: 'Magnified candidate' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toHaveCount(0);
});

async function openSession(page: Page, qualified = true, uncertain = false, split = false) {
  await page.route(/\/src\/analysis\/flow\/browser\/automatic\.ts(?:\?t=\d+)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export async function startAutomaticReplay(media, publish) {
      const {frames} = media.index;
      const boundary = (i) => ({frameId:frames[i].id,timeUs:frames[i].presentationUs,confidence:'high',evidence:['Visible']});
      publish({kind:'court',result:{status:'detected',corners:[{x:60,y:300},{x:580,y:300},{x:500,y:100},{x:140,y:100}],lines:[]}});
      publish({kind:'players',result:{status:'unavailable',reason:'insufficient-evidence'}});
      publish({kind:'active-play',analysis:{
        schemaVersion:1,complete:true,reviewedThroughUs:frames.at(-1).presentationUs,timeBasis:'presentation-assumed-real-time',
        gaps:${uncertain} ? [{startUs:0,endUs:200000,reason:'Camera cut'}] :
          ${split} ? [{startUs:500000,endUs:800000,reason:'Visibility gap'}] : [],
        intervals:${uncertain} ? [] : [{start:boundary(9),end:boundary(36),durationSeconds:0.9,realDurationSeconds:0.9,completeness:'complete',gaps:[]}],
        contacts:{qualification:'${qualified ? 'qualified' : 'development'}',complete:true,reviewedThroughUs:frames.at(-1).presentationUs,partialFromUs:null,
          events:[{...boundary(21),kind:'return',side:'near',earliestUs:665000,latestUs:700000}]},
        shuttle:frames.map((frame,i)=>({frameId:frame.id,timeUs:frame.presentationUs,offset:{x:0,y:0},cutBefore:false,
          segment:1,point:i < 10 && i > 2 ? null : {x:100+i*2,y:50+i}}))
      }});
    }`,
  }));
  await page.goto('/');
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await expect(page.getByRole('button', { name: 'Export rally intervals', exact: true })).toBeVisible({ timeout: 15_000 });
}

test('ordinary replay links rallies and qualified hits to frames, with trail and quality advice', async ({ page }) => {
  await openSession(page);
  const summary = page.getByRole('region', { name: 'Match summary' });
  await expect(summary).toBeVisible();
  await summary.getByRole('button', { name: /Rally 1/ }).press('Enter');
  const frame = page.getByRole('spinbutton', { name: 'Frame number' });
  await expect(frame).toHaveValue('10');
  await summary.getByRole('button', { name: /Return/ }).press('Enter');
  await expect(frame).toHaveValue('22');
  await expect(page.getByRole('img', { name: 'Observed shuttle trail' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Racket contact' })).toBeVisible();
  await page.getByText('Recording quality', { exact: true }).click();
  await expect(page.getByText(/120 or 240 fps/)).toBeVisible();
  await expect(page.getByText(/53 of 60 samples have an observed position/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('unresolved rally counts stay unknown through saved and exported history', async ({ page }) => {
  await openSession(page, false, true);
  await page.getByText('Session history', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Save sessions on this device' }).check();
  await expect(page.getByText(/Rally count uncertain/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export history' }).click();
  const history = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(history.sessions[0].rallies).toBeNull();
});

test('personal progress keeps chronological order when an older session was edited last', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('smartsmash.sessions.v1', JSON.stringify({
      version: 1, enabled: true, sessions: [110, 125].map((speed, i) => ({
        id: 'clip' + i, player: 'Avery', category: 'metric · setup', savedAt: 1700000000000 + i * 86400000,
        rallies: 1, shots: 4, durationUs: 3000000, speeds: [speed],
      })),
    }));
  });
  await page.goto('/');
  await page.getByText('Session history', { exact: true }).click();
  await expect(page.getByText(/Session medians/)).toContainText('110.0 → 125.0');
});

test('highlights play and export a local source-linked playlist without unverified contacts', async ({ page }) => {
  await openSession(page, false);
  const summary = page.getByRole('region', { name: 'Match summary' });
  await expect(summary.getByRole('button', { name: 'Play highlights' })).toBeEnabled();
  await expect(summary.getByRole('button', { name: /Return/ })).toHaveCount(0);
  await summary.getByRole('button', { name: 'Play highlights' }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  const downloading = page.waitForEvent('download');
  await summary.getByRole('button', { name: 'Export playlist' }).click();
  const json = JSON.parse(await readFile(await (await downloading).path(), 'utf8'));
  expect(json).toMatchObject({ kind: 'smartsmash-highlights', source: { sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/) } });
  expect(json.clips).toHaveLength(1);
  expect(json.clips[0].startUs).toBeLessThanOrEqual(300000);
  expect(json.clips[0].endUs).toBeGreaterThanOrEqual(1200000);
});

test('session history is opt-in, survives reopening, deduplicates and can be deleted', async ({ page }) => {
  await openSession(page);
  const history = page.getByText('Session history', { exact: true });
  await expect(history).toBeVisible();
  await history.press('Enter');
  const enable = page.getByRole('checkbox', { name: 'Save sessions on this device' });
  await expect(enable).not.toBeChecked();
  await enable.check();
  await expect(page.getByRole('button', { name: 'Delete session' })).toHaveCount(1);
  await page.reload();
  await page.getByLabel('Local MP4', { exact: true }).setInputFiles(recording);
  await expect(page.getByRole('button', { name: 'Export rally intervals', exact: true })).toBeVisible();
  await history.press('Enter');
  await expect(enable).toBeChecked();
  await expect(page.getByRole('button', { name: 'Delete session' })).toHaveCount(1);
  await enable.uncheck();
  await page.getByRole('button', { name: 'Delete session' }).click();
  await expect(page.getByText('No saved sessions.')).toBeVisible();
});

test('highlights respect disjoint support and return to the original frame', async ({ page }) => {
  await openSession(page, false, false, true);
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  const play = page.getByRole('button', { name: 'Play highlights' });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export playlist' }).click();
  const { clips } = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(clips).toMatchObject([{ startUs: 300000, endUs: 500000 }, { startUs: 800000, endUs: 1200000 }]);
  await play.press('Enter');
  await expect(field).toHaveValue('36');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Return to frame 1' }).click();
  await expect(field).toHaveValue('1');
});

test('keeps replay available if history storage is full and lets the user retry from the same frame', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    let first = true;
    Storage.prototype.setItem = function(key, value) {
      if (first && key.includes('sessions')) {
        first = false;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      setItem.call(this, key, value);
    };
  });
  await openSession(page);
  await page.getByText('Session history', { exact: true }).press('Enter');
  const enable = page.getByRole('checkbox', { name: 'Save sessions on this device' });
  await enable.click();
  await expect(page.getByRole('alert')).toContainText('browser storage');
  await expect(enable).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await enable.check();
  await page.getByRole('button', { name: 'Clear session' }).click();
  await page.getByText('Session history', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Delete session' })).toBeVisible();
  await expect(page.getByText(/Reopen the original video/)).toBeVisible();
});

test('leaderboard requires explicit access and handles unavailable service without blocking replay', async ({ page }) => {
  let requests = 0;
  await page.route('**/__smartsmash/leaders*', route => {
    requests++;
    return route.fulfill({ status: 503 });
  });
  await openSession(page);
  const board = page.getByText('Leaderboard', { exact: true });
  await expect(board).toBeVisible();
  await board.press('Enter');
  expect(requests).toBe(0);
  await page.getByRole('button', { name: 'Load leaderboard' }).click();
  await expect(page.getByText(/Leaderboard unavailable/)).toBeVisible();
  expect(requests).toBe(1);
  await expect(page.getByRole('button', { name: 'Submit score' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
});

test('leaderboard recovers from an origin rejection and filters reviewed scores before reporting', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/__smartsmash/leaders*', route => {
    const request = route.request();
    requests.push(request.method() === 'GET' ? new URL(request.url()).search : request.postDataJSON());
    if (requests.length === 1) return route.fulfill({ status: 403, json: { error: 'Use the local replay window.' } });
    if (requests.length === 4) return route.fulfill({ json: [
      { id: 'next', rank: 1, alias: 'Ellis', country: 'GB', kmh: 148 },
    ] });
    if (request.method() === 'GET') return route.fulfill({ json: [
      { id: 'existing', rank: 1, alias: 'Avery', country: 'GB', kmh: 168 },
      { id: 'next', rank: 2, alias: 'Ellis', country: 'GB', kmh: 148 },
    ] });
    return route.fulfill({ json: {} });
  });
  await openSession(page);
  await page.getByText('Leaderboard', { exact: true }).click();
  const button = page.getByRole('button', { name: 'Load leaderboard' });
  await button.click();
  await expect(page.getByText(/Leaderboard unavailable/)).toBeVisible();
  await page.getByLabel(/Country filter/).fill('gb');
  await button.click();
  await expect(page.getByText(/Leaderboard unavailable/)).toHaveCount(0);
  await expect(page.getByText('#2 · Ellis', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Report score by Avery' }).click();
  await expect(page.getByText(/Report sent/)).toBeVisible();
  await expect(page.getByText('#1 · Ellis', { exact: false })).toBeVisible();
  await expect(page.getByText(/Avery/)).toHaveCount(0);
  expect(requests).toEqual(['', '?country=GB', { action: 'report', id: 'existing' }, '?country=GB']);
});

test('withdrawal stays confirmed when reloading ranks fails and the user can retry just the list', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/__smartsmash/leaders*', route => {
    const request = route.request();
    requests.push(request.method() === 'GET' ? new URL(request.url()).search : request.postDataJSON());
    if (requests.length === 1) return route.fulfill({ json: [
      { id: 'existing', rank: 1, alias: 'Avery', country: 'GB', kmh: 168 },
      { id: 'next', rank: 2, alias: 'Ellis', country: 'GB', kmh: 148 },
    ] });
    if (requests.length === 2) return route.fulfill({ json: {} });
    if (requests.length === 3) return route.fulfill({ status: 503 });
    return route.fulfill({ json: [{ id: 'next', rank: 1, alias: 'Ellis', country: 'GB', kmh: 148 }] });
  });
  await openSession(page);
  await page.getByText('Leaderboard', { exact: true }).click();
  await page.getByLabel(/Country filter/).fill('gb');
  const load = page.getByRole('button', { name: 'Load leaderboard' });
  await load.click();
  await page.getByLabel(/Open a private receipt/).setInputFiles({
    name: 'receipt.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ id: 'existing', receipt: 'private-test-receipt' })),
  });
  await page.getByRole('button', { name: 'Withdraw submission' }).click();
  await expect(page.getByText(/Submission withdrawn/)).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('refresh rankings');
  await expect(page.getByText(/Avery|Ellis|Couldn’t withdraw/)).toHaveCount(0);
  await load.click();
  await expect(page.getByText('#1 · Ellis', { exact: false })).toBeVisible();
  expect(requests).toEqual(['?country=GB', { action: 'remove', id: 'existing', receipt: 'private-test-receipt' },
    '?country=GB', '?country=GB']);
});

test('exports a silent derivative locally, with source recording still available', async ({ page }) => {
  await openSession(page);
  const clip = page.getByRole('button', { name: 'Export silent clips' });
  await expect(clip).toBeVisible();
  await clip.press('Enter');
  await page.getByRole('button', { name: 'Cancel export' }).press('Enter');
  await expect(clip).toBeEnabled();
  await expect(page.getByText(/Clip export failed/)).toHaveCount(0);
  const download = page.waitForEvent('download');
  await clip.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('smartsmash-highlights-derivative.webm');
  expect((await readFile(await file.path())).byteLength).toBeGreaterThan(500);
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type',
    '-of', 'csv=p=0', await file.path()], { windowsHide: true, encoding: 'utf8' });
  expect(streams.trim()).toBe('video');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
});

async function mockBoundedSpeeds(page: Page, mixed = false) {
  const sourceSha256 = createHash('sha256').update(await readFile(recording)).digest('hex');
  const comparison = { sourceSha256, calibrationId: 'target', calibrationRevision: 1, depth: 'bounded',
    lowerKmh: 123, upperKmh: 127, metricVersion: 'plane-cork-15-45ms-v1' };
  const windows = [{ startUs: 745000, endUs: 1000000, kmh: 125, comparison }];
  if (mixed) windows.push({ startUs: 1050000, endUs: 1200000, kmh: 124,
    comparison: { ...comparison, sourceSha256: 'a'.repeat(64) } });
  await page.route(/\/src\/analysis\/rally\/replay-measurements\.ts(?:\?t=\d+)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export * from '/src/analysis/rally/replay-measurements.ts?original';
      export function recordingSpeedIndex() { return {status:'ready',eligibleSmashes:2,windows:${JSON.stringify(windows)}}; }`,
  }));
}

test('highlights a single bounded measurement with explicit eligible coverage and replay', async ({ page }) => {
  await mockBoundedSpeeds(page);
  await openSession(page);
  const summary = page.getByRole('region', { name: 'Match summary' });
  await expect(summary.getByText('1 of 2 eligible')).toBeVisible();
  await expect(summary.getByRole('heading', { name: 'Only measured smash' })).toBeVisible();
  const highlight = summary.getByRole('button', { name: /Replay measured smash 1/ });
  await expect(highlight).toContainText('123.0–127.0 km/h');
  await highlight.press('Enter');
  await expect(page.getByRole('button', { name: 'Return to frame 1' })).toBeVisible();
});

test('withholds mixed-source measurements from playback, highlights, history and the leaderboard', async ({ page }) => {
  await mockBoundedSpeeds(page, true);
  await page.route('**/__smartsmash/leaders*', route => route.fulfill({ json: [] }));
  await openSession(page);
  const summary = page.getByRole('region', { name: 'Match summary' });
  await expect(summary.getByRole('button', { name: /Replay measured smash/ })).toHaveCount(0);
  await expect(summary.getByText('Average speed 15–45 ms after contact')).toHaveCount(0);
  const field = page.getByRole('spinbutton', { name: 'Frame number' });
  await field.fill('25');
  await field.press('Enter');
  await expect(page.getByText(/measurements belong to another recording/)).toBeVisible();
  await expect(page.getByText('125 km/h')).toHaveCount(0);
  await summary.getByText('Session history', { exact: true }).click();
  await summary.getByRole('checkbox', { name: 'Save sessions on this device' }).check();
  await expect(summary.getByRole('button', { name: 'Delete session' })).toBeVisible();
  await expect(summary.getByLabel('Local player name')).toHaveCount(0);
  await summary.getByText('Leaderboard', { exact: true }).click();
  await summary.getByRole('button', { name: 'Load leaderboard' }).click();
  await expect(summary.getByText(/No eligible measurement/)).toBeVisible();
  await expect(summary.getByLabel('Your measured smash')).toHaveCount(0);
});

test('requires a separate score preview and sends only the selected measurement', async ({ page }) => {
  const actions: unknown[] = [];
  await page.route('**/__smartsmash/leaders*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [
      { id: 'existing', rank: 1, alias: 'Avery', country: 'GB', kmh: 168 },
    ] });
    const body = route.request().postDataJSON();
    actions.push(body);
    if (body.action === 'status') return route.fulfill({ json: { status: 'rejected', reason: 'Missing independent evidence' } });
    return route.fulfill({ json: { id: 'test-entry', receipt: 'private-test-receipt' } });
  });
  await page.route(/\/src\/analysis\/rally\/replay-measurements\.ts(?:\?t=\d+)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export * from '/src/analysis/rally/replay-measurements.ts?original';
      export function recordingSpeedIndex() { return {status:'ready',windows:[{startUs:745000,endUs:1000000,kmh:125}]}; }`,
  }));
  await openSession(page);
  const board = page.getByText('Leaderboard', { exact: true });
  await expect(board).toBeVisible();
  await board.click();
  await page.getByRole('button', { name: 'Load leaderboard' }).click();
  await expect(page.getByText(/Avery/)).toBeVisible();
  await page.getByLabel('Player alias').fill('Casey');
  await page.getByLabel('Your country code').fill('gb');
  await page.getByLabel('Your measured smash').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Preview submission' }).click();
  expect(actions).toEqual([]);
  await page.getByRole('button', { name: 'Submit score' }).click();
  await expect(page.getByText(/Pending review/)).toBeVisible();
  expect(actions).toEqual([{ action: 'submit', alias: 'Casey', country: 'GB', kmh: 125 }]);
  const check = page.getByRole('button', { name: 'Check submission status' });
  await expect(check).toBeVisible();
  await check.press('Enter');
  await expect(page.getByText(/Rejected.*Missing independent evidence/)).toBeVisible();
  expect(actions[1]).toEqual({ action: 'status', id: 'test-entry', receipt: 'private-test-receipt' });
  await page.getByRole('button', { name: 'Withdraw submission' }).click();
  await expect(page.getByText(/Submission withdrawn/)).toBeVisible();
  expect(actions[2]).toEqual({ action: 'remove', id: 'test-entry', receipt: 'private-test-receipt' });
  await page.getByLabel('Player alias').fill('_bad');
  await page.getByLabel('Your measured smash').selectOption({ index: 1 });
  await expect(page.getByRole('button', { name: 'Preview submission' })).toBeDisabled();
  await page.getByLabel('Player alias').fill('Étienne');
  await expect(page.getByRole('button', { name: 'Preview submission' })).toBeEnabled();
});
