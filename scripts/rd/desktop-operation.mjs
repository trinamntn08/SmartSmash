import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { courtUnavailable } from '../../src/analysis/badminton/stages/reasons.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const outDir = join(root, '.tmp/sandbox/operations');
const config = { root, configFile: false, publicDir: false, mode: 'rd-pipeline', logLevel: 'silent' };
const send = update => process.stdout.write(JSON.stringify(update) + '\n');

async function prepare() {
  const { build } = await import('vite');
  await build({ ...config, build: {
    outDir, emptyOutDir: true, rolldownOptions: {
      input: join(root, 'src/analysis/flow/browser/desktop-operation.ts'),
      preserveEntrySignatures: 'strict', output: { entryFileNames: 'operation.js' },
    },
  } });
  await writeFile(join(outDir, 'index.html'), '<!DOCTYPE html><input type="file">');
  await cp(join(root, '.tmp/web-public/player-model'), join(outDir, 'player-model'), { recursive: true });
}

function ffmpegCourt({ contract, algorithm, params, recording, inputs }) {
  if (contract.id !== 'court.fit' || contract.version !== 1 || algorithm.version !== 1 ||
    Object.keys(params).length || !inputs.frames) throw new Error('Invalid FFmpeg court request.');
  // This method samples the recording independently. Only an observed net belongs in the court result.
  const result = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/rd/court-cli.mjs'), recording], {
    windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  }));
  if (result.status !== 'detected') return courtUnavailable(result.reason);
  const point = ([x, y]) => ({ x, y });
  return { status: 'ok', value: {
    status: 'detected', corners: result.corners.map(point), lines: result.lines.map(line => line.map(point)),
    alignment: result.alignment, netY: result.netY,
    ...(result.net && !result.netEstimated && { net: result.net.map(point) }),
  } };
}

async function browserOperation({ recording, ...request }) {
  const { chromium } = await import('playwright');
  const { preview } = await import('vite');
  const { smartFlowYoloServer } = await import('./smartflow-yolo-server.ts');
  const { temporalServer } = await import('./temporal-server.ts');
  const token = randomUUID();
  // Serve only the built worker assets. The recording path never becomes an HTTP endpoint.
  const access = {
    name: 'desktop-session',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.headers.cookie !== 'session=' + token) return res.writeHead(403).end();
        next();
      });
    },
  };
  const server = await preview({
    ...config, build: { outDir }, appType: 'mpa', preview: { host: '127.0.0.1', port: 0, cors: false },
    plugins: [access, smartFlowYoloServer(), temporalServer()],
  });
  let browser;
  try {
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.context().addCookies([{ name: 'session', value: token, url: origin, httpOnly: true, sameSite: 'Strict' }]);
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin);
    await page.locator('input').setInputFiles(recording);
    await page.exposeFunction('progress', (done, total) => {
      if (total > 0) send({ progress: Math.max(0.01, Math.min(1, done / total)) });
    });
    return await page.evaluate(async request => {
      const { runOperation } = await import('/operation.js');
      return runOperation(document.querySelector('input').files[0], request, window.progress);
    }, request);
  } finally {
    try { await browser?.close(); }
    finally { await server.close(); }
  }
}

if (process.argv[2] === '--prepare') {
  await prepare();
} else {
  // The host assigns its kill-on-close job before sending stdin. Start no child before EOF.
  const input = await text(process.stdin);
  send({ progress: 0.01 });
  try {
    const request = JSON.parse(input);
    if (!isAbsolute(request.recording) || !(await stat(request.recording)).isFile()) {
      throw new Error('Choose a local recording.');
    }
    send(request.algorithm.id === 'ffmpeg-court-lines' ? ffmpegCourt(request) : await browserOperation(request));
  } catch (error) {
    send({ status: 'execution-error', reason: error.message });
  }
}
