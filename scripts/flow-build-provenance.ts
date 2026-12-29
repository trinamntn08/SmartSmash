import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { globSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { smartFlowYoloPaths } from './rd/smartflow-yolo-server.ts';

const sandboxLock = 'integrations/smartflow-desktop/sandbox.lock.json';
const moduleId = 'virtual:smartsmash-flow-build';
const resolvedId = `\0${moduleId}`;

/** The runtime packages a run's provenance names, mapped to their entries in the lockfile. */
const provenancePackages = { decoder: 'mp4box', detectorRuntime: '@mediapipe/tasks-vision' } as const;

/** Read the installed versions from the lockfile, so provenance follows a dependency update without an edit. */
export function installedVersions(root: string): Record<keyof typeof provenancePackages, string> {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
    packages?: Record<string, { version?: string } | undefined>;
  };
  const version = (name: string) => {
    const found = lock.packages?.[`node_modules/${name}`]?.version;
    if (!found) throw new Error(`package-lock.json has no installed version for ${name}.`);
    return found;
  };
  return { decoder: version(provenancePackages.decoder), detectorRuntime: version(provenancePackages.detectorRuntime) };
}

export function flowBuildProvenance(): Plugin {
  let root: string;
  return {
    name: 'smartsmash-flow-build-provenance',
    configResolved(config) { root = config.root; },
    resolveId(id) { return id === moduleId ? resolvedId : undefined; },
    load(id) {
      if (id !== resolvedId) return;
      const files = globSync(['src/**/*.{ts,tsx}', sandboxLock, 'package-lock.json', 'scripts/prepare-player-model.mjs',
        'scripts/rd/smartflow-yolo*', 'scripts/rd/prepare-temporal.py', 'scripts/rd/temporal-server.ts'], { cwd: root })
        .map((path) => path.replaceAll('\\', '/')).filter(path => path !== 'src/flow/sandbox-binary.ts').sort();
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
      const paths = smartFlowYoloPaths(root);
      const yoloModels = Object.fromEntries((['pose', 'shuttle'] as const).flatMap(kind => statSync(paths[kind], { throwIfNoEntry: false })?.isFile()
        ? [[kind, { name: basename(paths[kind]), sha256: createHash('sha256').update(readFileSync(paths[kind])).digest('hex') }]]
        : []));
      return `export const flowBuild = ${JSON.stringify({
        revision, sourceCodeSha256: hash.digest('hex'), yoloModels, packages: installedVersions(root),
      })};`;
    },
    handleHotUpdate({ server, file, modules }) {
      const local = relative(root, file).replaceAll('\\', '/');
      if (local !== sandboxLock && local !== 'package-lock.json' && !local.startsWith('src/')) return;
      const build = server.moduleGraph.getModuleById(resolvedId);
      if (!build) return;
      server.moduleGraph.invalidateModule(build);
      return [...modules, build];
    },
  };
}
