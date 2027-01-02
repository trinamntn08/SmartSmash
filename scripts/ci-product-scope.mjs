import { execFileSync } from 'node:child_process';

const sourceOnly = /^(?:docs\/|\.(?:agents|claude|codex)\/|integrations\/project-starter\/|tools\/agent_config\/)/;
const agentTool = /^tools\/(?:agent_usage|check_agents|render_architecture|review_git|run_read_only|task_worktree|test_[^/]+)\.py$/;
const rootDocs = /^(?:AGENTS|CLAUDE|DEVELOPMENT|GEMINI|GOALS|PLANS|PROMPTS|README)\.md$/;
const fullBrowserPaths = new Set([
  'integrations/smartflow-desktop/sandbox.lock.json',
  'scripts/ci-product-scope.mjs',
  'scripts/flow-build-provenance.ts',
  'scripts/generate-browser-fixture.mjs',
  'scripts/prepare-player-model.mjs',
  'scripts/prepare-sandbox.mjs',
  'tests/fixtures/browser-v1.json',
]);
const fullBrowserInput = /^(?:src\/(?:flow|media)\/|tests\/e2e\/)/;
const productInput = /^(?:src\/|scripts\/|android\/|integrations\/smartflow-desktop\/|(?:index|rd-pipeline)\.html$)/;

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function scope(event, before) {
  if (event !== 'pull_request' && event !== 'push') return 'full';

  let paths;
  try {
    if (event === 'pull_request') {
      git('rev-parse', '--verify', 'HEAD^2');
      before = git('rev-parse', '--verify', 'HEAD^1').trim();
    }
    if (!/^[a-f0-9]{40}$/.test(before)) return 'full';
    // Include the old path of a rename so moving product code into a docs
    // directory still receives product coverage.
    paths = git('diff', '--name-only', '--no-renames', '-z', before, 'HEAD', '--').split('\0').filter(Boolean);
  } catch {
    return 'full';
  }

  let result = 'none';
  for (const path of paths) {
    if (sourceOnly.test(path) || agentTool.test(path) || rootDocs.test(path)) continue;
    if (fullBrowserPaths.has(path) || fullBrowserInput.test(path)) return 'full';
    if (path.startsWith('tests/unit/')) {
      if (result === 'none') result = 'unit';
    } else if (productInput.test(path)) {
      result = 'smoke';
    } else {
      // Include new paths, global configuration and changes to CI itself.
      return 'full';
    }
  }
  return result;
}

const [, , event, before = ''] = process.argv;
console.log(scope(event, before));
