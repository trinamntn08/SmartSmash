import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });

async function main(video) {
  const first = await input[Symbol.asyncIterator]().next();
  if (first.done || !video) throw new Error('A local recording and its court geometry are required.');
  const court = JSON.parse(first.value);
  let cancel;
  const cancelled = new Promise((resolve) => { cancel = resolve; });
  input.once('close', cancel);
  const server = await createServer({
    root, configFile: false, publicDir: '.tmp/web-public', cacheDir: '.tmp/rd-vite', logLevel: 'silent',
    optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    plugins: [{ name: 'rd-replay-input', configureServer(vite) {
      vite.middlewares.use('/__rd-replay', (_request, response) => {
        response.setHeader('content-type', 'text/html');
        response.end('<!doctype html><meta charset="utf-8"><input type="file" />');
      });
    } }],
  });
  let browser;
  try {
    await server.listen();
    if (input.closed) return;
    const address = server.httpServer.address();
    const origin = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ channel: 'chrome' }).catch(() => {
      throw new Error('Install desktop Google Chrome to enable replay metrics.');
    });
    if (input.closed) return;
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.exposeBinding('publishNativeReplay', (_source, snapshot) => new Promise((resolve, reject) => {
      process.stdout.write(`${JSON.stringify(snapshot)}\n`, (error) => error ? reject(error) : resolve());
    }));
    await page.goto(`${origin}/__rd-replay`);
    await page.locator('input').setInputFiles(video);
    await Promise.race([cancelled, page.evaluate(async (geometry) => {
      const { analyzeNativeReplay } = await import('/scripts/rd/replay-browser.ts');
      const recording = document.querySelector('input').files[0];
      let writes = Promise.resolve();
      await analyzeNativeReplay(recording, geometry, (snapshot) => {
        writes = writes.then(() => window.publishNativeReplay(snapshot));
      });
      await writes;
    }, court)]);
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
  }
}

try {
  await main(process.argv[2]);
} catch (error) {
  console.error(error.message.replace(/^page\.evaluate: (?:Error: )?/, ''));
  process.exitCode = 1;
} finally {
  input.close();
}
