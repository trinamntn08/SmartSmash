import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const directory = fileURLToPath(new URL('.', import.meta.url));
const local = join(root, '.tmp', 'rd-venv');
const python = join(local, 'Scripts', 'python.exe');

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw new Error(`Could not start ${basename(command)}. Make sure it is installed and on PATH.`);
  if (result.status !== 0) throw new Error(`${basename(command)} exited with status ${result.status ?? result.signal}.`);
}

async function main() {
  if (process.platform !== 'win32') throw new Error('The SmartSmash R&D viewer currently runs on Windows.');
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const check = spawnSync(tool, ['-version'], { stdio: 'ignore', windowsHide: true });
    if (check.status !== 0) throw new Error(`Install ${tool} and make it available on PATH.`);
  }
  const requirements = join(directory, 'requirements.txt');
  const setupMarker = join(local, 'requirements.installed');
  const manifest = await readFile(requirements, 'utf8');
  const installed = await readFile(setupMarker, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const hasEnvironment = existsSync(python);
  if (!hasEnvironment) {
    await mkdir(local, { recursive: true });
    run('py', ['-3.10', '-m', 'venv', local]);
  }
  if (!hasEnvironment || installed !== manifest) {
    run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', requirements]);
    await writeFile(setupMarker, manifest);
  }
  const hasBrowserRuntime = existsSync(join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'));
  run(process.execPath, [join(root, 'scripts', 'prepare-player-model.mjs'), ...(hasBrowserRuntime ? [] : ['--model-only'])]);
  run(python, [join(directory, 'viewer.py'), ...process.argv.slice(2)]);
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
