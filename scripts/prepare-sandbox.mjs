import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pin from '../integrations/smartflow-desktop/sandbox.lock.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = join(root, '.tmp', 'smartflow', pin.commit);
const source = join(cache, 'source');
const wasm = join(cache, 'smartflow.wasm');
const sdk = join(cache, 'sdk');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

function run(tool, ...args) {
  execFileSync(tool, args, { stdio: 'inherit', windowsHide: true });
}

function checkout() {
  const git = (...args) => run('git', '-C', source, ...args);
  mkdirSync(source, { recursive: true });
  if (!existsSync(join(source, '.git'))) git('init', '-q');
  const read = (...args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
  if (!existsSync(join(source, 'CMakeLists.txt'))) {
    git('fetch', '--depth=1', pin.repository, pin.commit);
    git('checkout', '--detach', pin.commit);
  }
  if (read('rev-parse', 'HEAD') !== pin.commit || read('status', '--porcelain')) {
    throw new Error('Expected a clean SmartFlow Sandbox checkout at ' + pin.commit + ' in ' + source);
  }
}

function buildModule() {
  checkout();
  const tools = join(root, '.tmp', 'smartflow', 'zig-' + pin.zig);
  const zig = process.env.SMARTFLOW_ZIG || join(tools, 'ziglang', process.platform === 'win32' ? 'zig.exe' : 'zig');
  if (!existsSync(zig) && !process.env.SMARTFLOW_ZIG) {
    run(python, '-m', 'pip', 'install', '--only-binary=:all:', '--no-deps', '--target', tools, 'ziglang==' + pin.zig);
  }
  run(python, join(source, 'tools/build_wasm.py'), wasm, '--zig', zig);
}

// Generated locally from the pinned source. No network or toolchain use on a cache hit.
export function prepareSandbox(desktop = false) {
  if (!existsSync(wasm)) buildModule();
  const bytes = readFileSync(wasm);
  if (sha(bytes) !== pin.wasmSha256) throw new Error('Sandbox checksum mismatch in ' + wasm);
  const api = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  if (api.sf_version() !== pin.abi) throw new Error('Unexpected SmartFlow ABI.');
  const target = join(root, 'src/flow/sandbox-binary.ts');
  const ts = `export const sandboxBase64 = '${bytes.toString('base64')}';\nexport const sandboxRevision = '${pin.commit}';\n`;
  if (!existsSync(target) || readFileSync(target, 'utf8') !== ts) writeFileSync(target, ts);

  if (desktop) {
    process.env.QT_ROOT ||= 'C:/Qt/6.11.1/msvc2022_64';
    if (!existsSync(join(sdk, 'installed.json'))) {
      checkout();
      const build = join(cache, 'build');
      run('cmake', '-S', source, '-B', build, '-G', 'Visual Studio 17 2022', '-A', 'x64',
        '-DBUILD_TESTING=OFF', '-DCMAKE_PREFIX_PATH=' + process.env.QT_ROOT);
      run('cmake', '--build', build, '--config', 'Release', '--parallel', '4');
      run('cmake', '--install', build, '--config', 'Release', '--prefix', sdk);
      const libraries = ['Flow', 'WorkflowWorkspaceWidget'].map(name => sha(readFileSync(join(sdk, 'lib', name + '.lib'))));
      writeFileSync(join(sdk, 'installed.json'), JSON.stringify({ ...pin, libraries }));
    }
    const installed = JSON.parse(readFileSync(join(sdk, 'installed.json'), 'utf8'));
    if (installed.commit !== pin.commit || installed.wasmSha256 !== pin.wasmSha256 ||
      ['Flow', 'WorkflowWorkspaceWidget'].some((name, i) => sha(readFileSync(join(sdk, 'lib', name + '.lib'))) !== installed.libraries[i])) {
      throw new Error('SDK does not match the installed Sandbox build in ' + sdk);
    }
  }
  return sdk;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) prepareSandbox(process.argv.includes('--desktop'));
