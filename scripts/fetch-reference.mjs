import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import reference from '../tests/fixtures/collet-reference-v1.json' with { type: 'json' };

const run = promisify(execFile);
const directory = fileURLToPath(new URL('../.tmp/reference/collet-18142286/', import.meta.url));
await mkdir(directory, { recursive: true });

async function md5(path) {
  return createHash('md5').update(await readFile(path)).digest('hex');
}

const results = await Promise.allSettled(Object.entries(reference.files).map(async ([name, expected]) => {
  const file = join(directory, name);
  if (await md5(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  }) === expected) return `${name} verified from the local cache`;

  const temporary = `${file}.${randomUUID()}.part`;
  try {
    await run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--ipv4', '--fail', '--location', '--silent', '--show-error',
      '--retry', '2', '--retry-max-time', '150', '--connect-timeout', '15', '--max-time', '90',
      '--output', temporary, `${reference.record}/files/${encodeURIComponent(name)}?download=1`,
    ], { windowsHide: true });
    if (await md5(temporary) !== expected) throw new Error(`${name} failed its Zenodo MD5 check`);
    await rename(temporary, file);
    return `${name} downloaded and verified`;
  } finally {
    await rm(temporary, { force: true });
  }
}));

for (const result of results) {
  if (result.status === 'fulfilled') {
    console.log(result.value);
  } else {
    console.error(result.reason.message);
    process.exitCode = 1;
  }
}
console.log(`${reference.doi} (${reference.license}) · ${directory}`);
