import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));

async function main() {
  if (process.platform !== 'win32') throw new Error('The SmartSmash Pipeline Builder launcher currently runs on Windows.');
  const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map((base) => join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find(existsSync);
  if (!chrome) throw new Error('Install desktop Google Chrome to open the Pipeline Builder.');

  await import('../prepare-player-model.mjs');
  const session = await mkdtemp(join(tmpdir(), 'smartsmash-pipeline-'));
  const output = join(session, 'site');
  const config = { root, mode: 'rd-pipeline', build: { outDir: output, emptyOutDir: false } };
  let server;
  let browser;
  let interrupted = false;
  const stop = () => {
    interrupted = true;
    browser?.kill();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await build(config);
    if (interrupted) return;
    await cp(join(root, '.tmp', 'web-public', 'player-model'), join(output, 'player-model'), { recursive: true });
    server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
    if (interrupted) return;
    const { port } = server.httpServer.address();
    const url = `http://127.0.0.1:${port}/rd-pipeline.html`;
    browser = spawn(chrome, [
      `--app=${url}`, `--user-data-dir=${join(session, 'chrome')}`,
      '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-background-networking',
    ], { stdio: 'ignore' });
    console.log(`SmartSmash Pipeline Builder: ${url}`);
    const [exitCode] = await once(browser, 'exit');
    if (!interrupted && exitCode !== 0) throw new Error('The Pipeline Builder Chrome window closed unexpectedly.');
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try { await server?.close(); }
    finally { await rm(session, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    if (interrupted) process.exitCode = 130;
  }
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
