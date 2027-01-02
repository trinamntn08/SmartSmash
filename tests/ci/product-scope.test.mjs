import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import test from 'node:test';

const script = fileURLToPath(new URL('../../scripts/ci-product-scope.mjs', import.meta.url));

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'smartsmash-ci-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'CI scope test');
  git('config', 'user.email', 'ci-scope@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', '.git/no-hooks');
  function commit(path, contents = path) {
    if (path) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), contents);
    }
    git('add', '.');
    git('commit', '-qm', 'Fixture change');
    return git('rev-parse', 'HEAD');
  }
  function scope(event, before = '') {
    return execFileSync(process.execPath, [script, event, before], { cwd, encoding: 'utf8' }).trim();
  }
  return { commit, scope, git };
}

test('a push checks the whole range and keeps docs and agent updates source-only', t => {
  const { commit, scope } = repository(t);
  const before = commit('README.md');
  commit('docs/guide.md');
  commit('tools/agent_config/VERSION');
  commit('tools/task_worktree.py');
  assert.equal(scope('push', before), 'none');

  const unitOnly = commit('tests/unit/example.test.ts');
  assert.equal(scope('push', before), 'unit');
  commit('src/review/example.ts');
  commit('docs/after-product.md');
  assert.equal(scope('push', unitOnly), 'smoke');
});

test('a PR uses the merge result against its base instead of pulling in unrelated changes on main', t => {
  const { commit, scope, git } = repository(t);
  commit('README.md');
  git('switch', '-qc', 'feature');
  commit('docs/feature.md');
  git('switch', '-q', 'main');
  commit('src/media/unrelated.ts');
  git('merge', '-q', '--no-ff', 'feature', '-m', 'Test merge');
  assert.equal(scope('pull_request'), 'none');
});

test('a rename out of a product path still checks the paths removed', t => {
  const { commit, scope, git } = repository(t);
  const before = commit('src/media/reader.ts');
  commit('docs/guide.md');
  git('mv', 'src/media/reader.ts', 'docs/reader.md');
  commit();
  assert.equal(scope('push', before), 'full');
});

test('missing history, unknown inputs and explicit full runs all use full coverage', t => {
  const { commit, scope } = repository(t);
  const before = commit('README.md');
  assert.equal(scope('push', 'f'.repeat(40)), 'full');
  assert.equal(scope('pull_request'), 'full');
  assert.equal(scope('release'), 'full');
  assert.equal(scope('schedule'), 'full');
  assert.equal(scope('workflow_dispatch'), 'full');
  commit('new-input.data');
  assert.equal(scope('push', before), 'full');
});
