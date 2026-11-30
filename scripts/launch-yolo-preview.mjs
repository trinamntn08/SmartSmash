import { spawn } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

const env = { ...process.env, VITE_SMARTSMASH_YOLO: '1', YOLO_CONFIG_DIR: resolve('.tmp/yolo-config') };
if (!env.SMARTSMASH_YOLO_POSE_MODEL && !env.SMARTSMASH_YOLO_SHUTTLE_MODEL) {
  throw new Error('Set SMARTSMASH_YOLO_POSE_MODEL or SMARTSMASH_YOLO_SHUTTLE_MODEL to a trusted local checkpoint.');
}
for (const key of ['SMARTSMASH_YOLO_PYTHON', 'SMARTSMASH_YOLO_POSE_MODEL', 'SMARTSMASH_YOLO_SHUTTLE_MODEL']) {
  if (!env[key]) continue;
  env[key] = resolve(env[key]);
  if (!(await stat(env[key])).isFile()) throw new Error(`${key} must point to a local file.`);
}
await mkdir(env.YOLO_CONFIG_DIR, { recursive: true });
const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1',
  '--port', '4191', '--strictPort', '--bypass-lock'], { env, stdio: 'inherit' });
child.once('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.once('exit', (code) => { process.exitCode = code ?? 1; });
