import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

const moduleId = 'virtual:smartsmash-flow-build';
const resolvedId = `\0${moduleId}`;

export function flowBuildProvenance(): Plugin {
  let root: string;
  return {
    name: 'smartsmash-flow-build-provenance',
    configResolved(config) { root = config.root; },
    resolveId(id) { return id === moduleId ? resolvedId : undefined; },
    load(id) {
      if (id !== resolvedId) return;
      const files = globSync(['src/**/*.{ts,tsx}', 'package-lock.json', 'scripts/prepare-player-model.mjs'], { cwd: root })
        .map((path) => path.replaceAll('\\', '/')).sort();
      const hash = createHash('sha256');
      for (const file of files) {
        const content = readFileSync(join(root, file));
        hash.update(`${file}:${content.length}\n`).update(content);
      }
      let revision: string | null = null;
      try {
        revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
      } catch {
        // Source archives have the same content fingerprint without a Git revision.
      }
      return `export const flowBuild = ${JSON.stringify({ revision, sourceCodeSha256: hash.digest('hex') })};`;
    },
    handleHotUpdate({ server, file, modules }) {
      const local = relative(root, file).replaceAll('\\', '/');
      if (local !== 'package-lock.json' && !local.startsWith('src/')) return;
      const build = server.moduleGraph.getModuleById(resolvedId);
      if (!build) return;
      server.moduleGraph.invalidateModule(build);
      return [...modules, build];
    },
  };
}
