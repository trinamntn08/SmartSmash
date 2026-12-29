import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';
import { prepareSandbox } from '../prepare-sandbox.mjs';

const root = resolve('.tmp/sandbox');
const build = join(root, 'desktop');
const host = join(build, 'Release/smartsmash-desktop.exe');
const worker = resolve('scripts/rd/desktop-operation.mjs');
const catalog = join(build, 'catalog.json');

function run(command, args) {
  const child = spawnSync(command, args, { stdio: 'inherit', windowsHide: true });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

async function writeCatalog() {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  try {
    const { desktopCatalog } = await server.ssrLoadModule('/scripts/rd/desktop-catalog.ts');
    mkdirSync(build, { recursive: true });
    writeFileSync(catalog, JSON.stringify(desktopCatalog()));
  } finally { await server.close(); }
}

if (process.platform !== 'win32') throw new Error('The SmartSmash Qt host requires Windows.');
const sdk = await prepareSandbox(true);
const bin = join(sdk, 'bin');
if (!existsSync(join(bin, 'platforms/qwindows.dll'))) throw new Error('SDK is missing the Windows Qt platform plugin.');
run('cmake', ['-S', 'integrations/smartflow-desktop', '-B', build, '-G', 'Visual Studio 17 2022', '-A', 'x64',
  '-DSmartFlow_DIR=' + join(sdk, 'lib/cmake/SmartFlow'), '-DCMAKE_PREFIX_PATH=' + process.env.QT_ROOT]);
run('cmake', ['--build', build, '--config', 'Release']);
await writeCatalog();
await import('../prepare-player-model.mjs');
run(process.execPath, [worker, '--prepare']);
process.env.PATH = bin + ';' + process.env.PATH;
process.env.QT_PLUGIN_PATH = bin;
process.env.QT_QPA_PLATFORM_PLUGIN_PATH = join(bin, 'platforms');
process.env.QT_QPA_PLATFORM = 'windows';
run(host, ['--catalog', catalog, '--worker', worker, '--node', process.execPath, ...process.argv.slice(2)]);
