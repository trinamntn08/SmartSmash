import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const { values: args } = parseArgs({ options: {
  manifest: { type: 'string' }, out: { type: 'string' }, clip: { type: 'string', multiple: true },
  repeat: { type: 'string', default: '3' }, 'timeout-seconds': { type: 'string', default: '480' },
} });
const repeats = Number(args.repeat);
const timeoutMs = Number(args['timeout-seconds']) * 1000;
if (!args.manifest || !args.out || !Number.isSafeInteger(repeats) || repeats < 1
  || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
  throw new Error('Use --manifest FILE --out NEW_DIRECTORY [--clip ID] [--repeat 3] [--timeout-seconds 480].');
}

function command(program, arguments_) {
  return execFileSync(program, arguments_, { encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 }).trim();
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

function writeJson(file, data) {
  return writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
}

async function inventory(clip, manifest) {
  const file = resolve(dirname(manifest), clip.video);
  const timeline = JSON.parse(command(process.execPath, ['scripts/benchmark-strokes.mjs', '--video', file, '--frame-times']));
  if (clip.sourceSha256 && timeline.sourceSha256 !== clip.sourceSha256) {
    throw new Error(`The source hash for ${clip.id} differs from the manifest.`);
  }
  const { streams } = JSON.parse(command('ffprobe', ['-v', 'error', '-show_entries',
    'stream=index,id,codec_type,codec_name,width,height,avg_frame_rate:stream_side_data=rotation', '-of', 'json', file]));
  const video = streams.find((stream) => stream.codec_type === 'video');
  const byteLength = (await stat(file)).size;
  return {
    file, timeline, source: {
      ...clip, byteLength, sourceSha256: timeline.sourceSha256, video,
      audio: streams.some((stream) => stream.codec_type === 'audio'),
      frameCount: timeline.frameTimesUs.length, lastFrameUs: timeline.frameTimesUs.at(-1),
    },
  };
}

function observeReplay() {
  const observations = { timesMs: {}, court: null, players: null, importError: null };
  window.replayBenchmark = observations;
  let started;
  document.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.files?.length) started ??= performance.now();
  }, true);
  const mark = (name) => { observations.timesMs[name] ??= Math.round(performance.now() - started); };
  // Sample only the renderer JS heap. Decoder, worker and accelerator memory are outside this metric.
  setInterval(() => {
    if (started === undefined) return;
    const bytes = performance.memory?.usedJSHeapSize;
    if (Number.isFinite(bytes)) observations.peakJsHeapBytes = Math.max(bytes, observations.peakJsHeapBytes ?? 0);
  }, 250);
  document.addEventListener('canplay', event => {
    if (started !== undefined && event.target instanceof HTMLVideoElement &&
        event.target.dataset.testid === 'recording-video') mark('firstPlayableFrame');
  }, true);
  const status = (id) => document.querySelector(`[aria-labelledby="${id}"] [role="status"]`)?.textContent;
  new MutationObserver(() => {
    if (started === undefined) return;
    if (document.querySelector('[data-testid="review-frame"][data-frame-id]')) mark('firstDecodedFrame');
    if (document.querySelector('#automatic-replay .player-tag')) mark('firstVisiblePlayerLabel');
    if (document.querySelector('[aria-label="Observed shuttle"]')) mark('firstVisibleShuttle');
    if (observations.timesMs.firstCompleteRally === undefined) {
      for (const rally of document.querySelectorAll('.match-summary .event-strip button')) {
        if (!rally.textContent?.startsWith('Rally ')) continue;
        mark('firstRallyMarker');
        if (!rally.textContent.includes('partial')) { mark('firstCompleteRally'); break; }
      }
    }
    const court = status('automatic-court-title');
    if (court && !court.startsWith('Finding the court')) {
      observations.court = court;
      mark('courtDecision');
    }
    const players = status('automatic-tracking-title');
    if (players && !players.startsWith('Tracking players')) {
      observations.players = players;
      mark('trackingDecision');
    }
    for (const button of document.querySelectorAll('.automatic-analysis-status button')) {
      if (button.textContent === 'Export analyzed rally intervals') mark('firstRallySnapshot');
      if (button.textContent === 'Export rally intervals') mark('rallyAnalysisFinished');
    }
    if (!document.querySelector('[data-testid="review-frame"]')) {
      observations.importError = document.querySelector('[role="alert"]')?.textContent ?? null;
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['data-frame-id'] });
}

async function samplePlayback(page) {
  const video = page.getByTestId('recording-video');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => {
    const video = document.querySelector('[data-testid="recording-video"]');
    return video && !video.paused && video.readyState >= 2;
  }, undefined, { timeout: 15_000 });
  const sample = await video.evaluate(async (video) => {
    const start = video.getVideoPlaybackQuality();
    const position = video.currentTime;
    const wall = performance.now();
    let bufferingEvents = 0;
    const waiting = () => { bufferingEvents += 1; };
    video.addEventListener('waiting', waiting);
    const endReason = await new Promise((resolve) => {
      const finish = (reason) => {
        clearTimeout(timer);
        video.removeEventListener('ended', ended);
        resolve(reason);
      };
      const ended = () => finish('ended');
      const timer = setTimeout(() => finish('window-elapsed'), 30_000);
      video.addEventListener('ended', ended, { once: true });
    });
    video.removeEventListener('waiting', waiting);
    const end = video.getVideoPlaybackQuality();
    return { endReason, wallMs: Math.round(performance.now() - wall),
      videoStartSeconds: position, videoEndSeconds: video.currentTime, bufferingEvents,
      totalFrames: end.totalVideoFrames - start.totalVideoFrames,
      droppedFrames: end.droppedVideoFrames - start.droppedVideoFrames };
  });
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  if (await pause.isVisible()) await pause.click();
  if (sample.totalFrames <= 0 || sample.videoEndSeconds <= sample.videoStartSeconds) {
    throw new Error('Native playback did not advance during the sampling window.');
  }
  return sample;
}

async function seek(page, frameNumber, clip) {
  const field = page.getByRole('spinbutton', { name: 'Frame number', exact: true });
  const start = performance.now();
  await field.fill(String(frameNumber));
  await field.press('Enter');
  const frame = await page.waitForFunction(({ display, sourcePrefix }) => {
    const id = document.querySelector('[data-testid="review-frame"]')?.getAttribute('data-frame-id');
    const displayed = document.querySelector('#automatic-replay .frame-toolbar dd')?.textContent;
    return id?.startsWith(sourcePrefix) && displayed === display ? id : null;
  }, { display: `${frameNumber} / ${clip.frameCount}`,
    sourcePrefix: `${clip.sourceSha256}:${clip.video.id ? `${Number(clip.video.id)}:` : ''}` }, { timeout: 15_000 });
  const wallMs = Math.round(performance.now() - start);
  const frameId = await frame.jsonValue();
  await frame.dispose();
  return { frameNumber, frameId, wallMs };
}

function observationFrame(seekResult, clip) {
  return {
    frameId: seekResult.frameId, frameNumber: seekResult.frameNumber,
    timeUs: clip.timeline.frameTimesUs[seekResult.frameNumber - 1],
    width: clip.source.video.width, height: clip.source.video.height,
  };
}

async function observeCourtGeometry(page, seekResult, clip) {
  const { corners, decision } = await page.evaluate(() => {
    const decision = window.replayBenchmark.court;
    const outline = document.querySelector('#automatic-replay .automatic-court-overlay .court-boundary');
    const view = outline?.ownerSVGElement?.getScreenCTM();
    const placement = outline?.getScreenCTM();
    if (!view || !placement) return { corners: null, decision };
    const { a, b, c, d, e, f } = view.inverse().multiply(placement);
    const corners = Array.from(outline.points, ({ x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f }));
    return { corners, decision };
  });
  return { ...observationFrame(seekResult, clip), decision, corners };
}

async function observePlayerMovement(page, seekResult, clip) {
  const frame = observationFrame(seekResult, clip);
  const players = await page.evaluate(({ width, height }) => {
    const rows = [...document.querySelectorAll('.rally-distances li')];
    if (!rows.length) return [];
    const court = document.querySelector('.rally-map .rally-court-surface');
    const groups = [...(court?.ownerSVGElement?.children ?? [])].filter((element) => element.localName === 'g');
    if (groups.length !== rows.length) throw new Error('Replay player distances and court map disagree about the tracks.');
    const courtWidth = court.getBBox().height;
    const color = (element) => element.style.getPropertyValue('--player-color');
    const pins = new Map([...document.querySelectorAll('#automatic-replay .rally-player-pin')]
      .map((pin) => [color(pin), pin.querySelector('.player-ring')]));
    const parseMetric = (text) => {
      const value = Number.parseFloat(text ?? '');
      return Number.isFinite(value) ? value : null;
    };
    return rows.map((row, index) => {
      const group = groups[index];
      if (color(group) !== color(row)) throw new Error('Replay player colors disagree about track order.');
      const dot = group.querySelector('.rally-court-dot');
      const ring = pins.get(color(row));
      return {
        track: row.querySelector('.movement-name')?.textContent,
        image: ring ? { x: Number.parseFloat(ring.style.left) * width / 100,
          y: Number.parseFloat(ring.style.top) * height / 100 } : null,
        court: dot ? { x: courtWidth - dot.cy.baseVal.value, y: dot.cx.baseVal.value } : null,
        distanceM: parseMetric(row.querySelector('.movement-distance')?.textContent),
        coveragePercent: parseMetric(row.querySelector('small')?.textContent),
      };
    });
  }, frame);
  return { ...frame, players };
}

async function run(browser, url, clip, mode, repeat, out) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const blockedWorkers = [];
  const result = { clipId: clip.source.id, mode, repeat, blockedWorkers };
  const prefix = join(out, `${clip.source.id}-${repeat}-${mode}`);
  try {
    if (mode === 'playback-only') {
      await context.route(/\/assets\/(court-detection|player-tracking|active-play)\.worker-[^/]+\.js$/, (route) => {
        blockedWorkers.push(new URL(route.request().url()).pathname);
        return route.abort();
      });
    }
    await page.addInitScript(observeReplay);
    await page.goto(url);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Load local file', exact: true }).click();
    await (await chooser).setFiles(clip.file);
    await page.waitForFunction(() => {
      const observation = window.replayBenchmark;
      return observation.timesMs.firstDecodedFrame !== undefined || observation.importError;
    }, undefined, { timeout: timeoutMs });
    const importError = await page.evaluate(() => window.replayBenchmark.importError);
    if (importError) throw new Error(importError);
    const field = page.getByRole('spinbutton', { name: 'Frame number', exact: true });
    result.appFrameCount = Number(await field.getAttribute('max'));
    if (result.appFrameCount !== clip.source.frameCount) throw new Error('Browser and FFprobe frame counts differ.');

    result.playback = await samplePlayback(page);
    if (mode === 'playback-only' && blockedWorkers.length !== 1) throw new Error('Expected only the court worker to be blocked.');
    if (mode === 'analysis') {
      await page.waitForFunction(() => window.replayBenchmark.court, undefined, { timeout: timeoutMs });
      const court = await page.evaluate(() => window.replayBenchmark.court);
      const expected = { detected: 'Court detected', unavailable: 'Court unavailable' }[clip.source.expectedCourt];
      if (expected && !court.startsWith(expected)) result.expectationError = `Expected ${expected}, observed ${court}`;
      if (court === 'Court detected') {
        await page.waitForFunction(() => {
          const { players, timesMs } = window.replayBenchmark;
          return players && timesMs.rallyAnalysisFinished !== undefined;
        }, undefined, { timeout: timeoutMs });
        const downloaded = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export rally intervals', exact: true }).click();
        const exportFile = `${prefix}-rallies.json`;
        await (await downloaded).saveAs(exportFile);
        const analysis = JSON.parse(await readFile(exportFile, 'utf8'));
        if (analysis.source.sourceSha256 !== clip.source.sourceSha256 || analysis.source.byteLength !== clip.source.byteLength
          || !analysis.complete) throw new Error('Replay export is incomplete or does not identify the indexed recording.');
        result.rallies = { file: relative(out, exportFile), intervals: analysis.intervals.length,
          contacts: analysis.contacts?.events.length ?? null, unavailableReason: analysis.unavailableReason ?? null };
      }
    }

    result.seeks = [];
    const reviewFrame = clip.source.reviewFrame ?? Math.ceil(result.appFrameCount / 2);
    const playerFrames = mode === 'analysis' && clip.source.playerFrames
      ? new Set([...clip.source.playerFrames, result.appFrameCount]) : new Set();
    if (playerFrames.size) result.playerObservations = [];
    const seekFrames = [...new Set([1, reviewFrame, result.appFrameCount, ...playerFrames])].sort((a, b) => a - b);
    for (const frameNumber of seekFrames) {
      const sought = await seek(page, frameNumber, clip.source);
      result.seeks.push(sought);
      if (mode === 'analysis' && frameNumber === reviewFrame) {
        result.courtObservation = await observeCourtGeometry(page, sought, clip);
        if (repeat === 1) {
          await page.getByRole('region', { name: 'Frame workspace' }).screenshot({ path: `${prefix}-review.png` });
        }
      }
      if (playerFrames.has(frameNumber)) result.playerObservations.push(await observePlayerMovement(page, sought, clip));
    }
    const latencies = result.seeks.map(s => s.wallMs).sort((a,b) => a-b);
    result.seekP95Ms = latencies[Math.ceil(latencies.length * .95)-1] ?? null;
    result.finalDistances = await page.locator('.rally-distances li').evaluateAll((rows) => rows.map((row) => ({
      player: row.querySelector('.movement-name')?.textContent,
      distance: row.querySelector('.movement-distance')?.textContent,
      coverage: row.querySelector('small')?.textContent,
    })));
  } catch (error) {
    result.error = error.message;
  } finally {
    result.observations = await page.evaluate(() => window.replayBenchmark).catch(() => null);
    await context.close();
  }
  return result;
}

const manifest = resolve(args.manifest);
const out = resolve(args.out);
const { clips } = JSON.parse((await readFile(manifest, 'utf8')).replace(/^\uFEFF/, ''));
if (!Array.isArray(clips) || clips.length === 0 || clips.some((clip) => !clip || typeof clip.video !== 'string' || !clip.video
  || typeof clip.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(clip.id)
  || (clip.sourceSha256 !== undefined && (typeof clip.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(clip.sourceSha256)))
  || (clip.reviewFrame !== undefined && (!Number.isSafeInteger(clip.reviewFrame) || clip.reviewFrame < 1))
  || (clip.playerFrames !== undefined && (!Array.isArray(clip.playerFrames) || clip.playerFrames.length === 0
    || clip.playerFrames.some((frame) => !Number.isSafeInteger(frame) || frame < 1)))
  || (clip.expectedCourt !== undefined && !['detected', 'unavailable'].includes(clip.expectedCourt)))
  || new Set(clips.map(({ id }) => id)).size !== clips.length) {
  throw new Error('Provide clips with unique lowercase IDs, video paths, and valid optional sourceSha256, expectedCourt, reviewFrame and playerFrames.');
}
if (args.clip?.some((id) => !clips.some((clip) => clip.id === id))) throw new Error('Unknown --clip ID in this manifest.');

await stat('dist/index.html');
const modelDir = 'dist/player-model';
const assets = ['dist/index.html', ...(await readdir('dist/assets')).sort().map((name) => join('dist/assets', name)),
  ...(await readdir(modelDir)).sort().map((name) => join(modelDir, name))];
const build = Object.fromEntries(await Promise.all(assets.map(async (file) => [file.replaceAll('\\', '/'), await sha256(file)])));
await mkdir(dirname(out), { recursive: true });
await mkdir(out);
const sources = [];
for (const clip of clips) {
  console.log(`Indexing ${clip.id}`);
  const indexed = await inventory(clip, manifest);
  if (clip.reviewFrame > indexed.source.frameCount) throw new Error(`Review frame exceeds the timeline of ${clip.id}.`);
  if (clip.playerFrames?.some((frame) => frame > indexed.source.frameCount)) {
    throw new Error(`A player frame exceeds the timeline of ${clip.id}.`);
  }
  await writeJson(join(out, `${clip.id}-timeline.json`), indexed.timeline);
  sources.push(indexed);
}
const selected = sources.filter(({ source }) => !args.clip || args.clip.includes(source.id));
const report = {
  schemaVersion: 1, startedAt: new Date().toISOString(), revision: command('git', ['rev-parse', 'HEAD']), build,
  host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, logicalCpus: cpus().length,
    memoryBytes: totalmem(), node: process.version, ffprobe: command('ffprobe', ['-version']).split(/\r?\n/)[0] },
  settings: { repeats, timeoutMs, viewport: { width: 1440, height: 900 }, playbackWindowSeconds: 30, headless: true },
  sources: sources.map(({ source }) => source), selectedClipIds: selected.map(({ source }) => source.id), runs: [],
};
const reportFile = join(out, 'report.json');
await writeJson(reportFile, report);

const server = await preview({ configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    report.host.chrome = browser.version();
    const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
    for (const clip of selected) {
      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        const modes = repeat % 2 ? ['analysis', 'playback-only'] : ['playback-only', 'analysis'];
        for (const mode of modes) {
          console.log(`Running ${clip.source.id} ${mode} ${repeat}/${repeats}`);
          const result = await run(browser, url, clip, mode, repeat, out);
          report.runs.push(result);
          await writeJson(reportFile, report);
          console.log(`${result.clipId} ${mode} ${repeat}: ${result.error ?? result.expectationError ?? 'recorded'}`);
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
report.finishedAt = new Date().toISOString();
await writeJson(reportFile, report);
console.log(`Report saved to ${reportFile}`);
if (report.runs.some(({ error, expectationError }) => error || expectationError)) process.exitCode = 1;
