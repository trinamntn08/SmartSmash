import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it.each([
  { consumer: 'flow-consumer', modules: ['flow'] },
  { consumer: 'badminton-consumer', modules: ['flow', 'analysis/badminton'] },
])('compiles and runs $consumer outside SmartSmash', async ({ consumer, modules }) => {
  const project = await mkdtemp(join(tmpdir(), 'smartsmash-flow-consumer-'));
  try {
    await mkdir(join(project, 'tests/fixtures'), { recursive: true });
    await cp(new URL('../../node_modules/@smartflow/sdk/', import.meta.url), join(project, 'node_modules/@smartflow/sdk'),
      { recursive: true });
    for (const module of modules) {
      await cp(new URL(`../../src/${module}/`, import.meta.url), join(project, 'src', module), {
        recursive: true, filter: path => !path.endsWith('sandbox-binary.ts'),
      });
    }
    expect(await readdir(join(project, 'src/flow'))).not.toContain('badminton');
    await cp(new URL(`../fixtures/${consumer}.ts`, import.meta.url), join(project, 'tests/fixtures', `${consumer}.ts`));
    await writeFile(join(project, 'package.json'), JSON.stringify({ type: 'module' }));
    await writeFile(join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
      target: 'ES2024', module: 'NodeNext', lib: ['ES2024', 'DOM'], types: [], strict: true, declaration: true, outDir: 'dist', rootDir: '.',
    } }));
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const options = { cwd: project, windowsHide: true, encoding: 'utf8' } as const;
    const build = spawnSync(process.execPath, [tsc, '--project', '.'], options);
    expect(build.status, build.error?.message ?? (build.stdout + build.stderr)).toBe(0);
    expect(execFileSync(process.execPath, [`dist/tests/fixtures/${consumer}.js`], options)).toBe('');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}, 60_000);
