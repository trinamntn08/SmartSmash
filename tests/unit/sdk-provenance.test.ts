import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { flowBuildProvenance } from '../../scripts/flow-build-provenance';

test('flow provenance follows the Sandbox pin and ignores obsolete generated binaries', () => {
  const root = mkdtempSync(join(tmpdir(), 'flow-pin-'));
  try {
    copyFileSync('package-lock.json', join(root, 'package-lock.json'));
    const folder = join(root, 'integrations/smartflow-desktop');
    mkdirSync(folder, { recursive: true });
    const pin = join(folder, 'sandbox.lock.json');
    const plugin = flowBuildProvenance() as unknown as {
      configResolved(config: {root: string}): void;
      load(id: string): string;
    };
    plugin.configResolved({root});
    const snapshot = () => plugin.load('\0virtual:smartsmash-flow-build');
    writeFileSync(pin, '{"commit":"first"}');
    const initial = snapshot();
    writeFileSync(pin, '{"commit":"next"}');
    const changed = snapshot();
    expect(changed).not.toEqual(initial);
    mkdirSync(join(root, 'src/flow'), { recursive: true });
    writeFileSync(join(root, 'src/flow/sandbox-binary.ts'), 'old generated module');
    expect(snapshot()).toEqual(changed);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
