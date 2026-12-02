import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('compiles and runs both flow entry points outside SmartSmash', async () => {
  const project = await mkdtemp(join(tmpdir(), 'smartsmash-flow-consumer-'));
  try {
    await mkdir(join(project, 'tests/fixtures'), { recursive: true });
    await cp(new URL('../../src/flow/', import.meta.url), join(project, 'src/flow'), { recursive: true });
    await cp(new URL('../fixtures/flow-consumer.ts', import.meta.url), join(project, 'tests/fixtures/flow-consumer.ts'));
    await writeFile(join(project, 'package.json'), JSON.stringify({ type: 'module' }));
    await writeFile(join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
      target: 'ES2024', module: 'NodeNext', lib: ['ES2024', 'DOM'], types: [], strict: true, declaration: true, outDir: 'dist', rootDir: '.',
    } }));
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const options = { cwd: project, windowsHide: true, encoding: 'utf8' } as const;
    const build = spawnSync(process.execPath, [tsc, '--project', '.'], options);
    expect(build.status, build.error?.message ?? (build.stdout + build.stderr)).toBe(0);
    expect(execFileSync(process.execPath, ['dist/tests/fixtures/flow-consumer.js'], options)).toBe('');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}, 60_000);
