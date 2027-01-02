# SmartSmash repository instructions

Codex, Antigravity and Claude Code share these instructions. [Codex setup](docs/codex-setup.md) · [Antigravity setup](docs/antigravity-setup.md) · [Claude Code setup](docs/claude-setup.md)

## Start here

- Check `git status --short --branch` and confirm the intended baseline. Preserve existing edits and worktree state. For a handoff involving a remote branch or pull request, verify the relevant upstream ref and commit before continuing.
- Read [current status](docs/status.md) and [project goals](GOALS.md) before changing app behavior. Apply any closer `AGENTS.md` in the directories you edit.
- Follow the [shared workflow](docs/agents/workflow.md) for implementation and review. Use [PLANS.md](PLANS.md) for work with dependent steps, shared contracts, or data migrations. Keep simple fixes proportional to their scope.

## Repository map

| Path | Contents | Role |
| --- | --- | --- |
| `src/review/` | React components, hooks, `src/review/styles.css`, recording import and playback workflows | `developer` |
| `src/rd-pipeline/` | Local SmartFlow workspace, served from `rd-pipeline.html` | `developer` |
| `src/analysis/` | Court detection, player tracking and rally analysis, including their workers, badminton stage definitions, presets, host contracts and browser flow adapter | `developer` |
| `src/flow/` | TypeScript bridge to the pinned Sandbox WebAssembly coordinator, host contracts, worker dispatch and result cache | `developer` |
| `integrations/smartflow-desktop/` | Windows Qt host, recording controls and inspector behavior | `developer` for UI and worker integration, primary for the [dependency lock](integrations/smartflow-desktop/sandbox.lock.json) and build |
| `src/measurement/`, `src/geometry/` | Timing, flight geometry, smash speed, ranking, projective math | `developer` |
| `src/media/` | Recording sources, frame readers, media worker and contracts | `developer` |
| `tests/unit/`, `tests/reference/` | Vitest suites | Primary or assigned `developer` |
| `tests/e2e/` | Playwright Chrome specs | Primary or assigned `developer` |
| `tests/fixtures/` | Shared timing, geometry, measurement and browser fixtures, and the portable flow consumer | Primary or assigned `developer` |
| `scripts/` | Fixtures, model preparation, benchmarks and the Android build. `scripts/rd/` holds the native R&D viewer and both SmartFlow launchers | Primary agent |
| `android/` | Gradle project for the offline Android preview | Primary agent |
| `integrations/project-starter/`, `tools/` | Agent checks, optional [local workflows and document tooling](docs/local-setup.md) | Primary agent |
| Agent configuration, `docs/` | [Architecture](docs/architecture.md), [algorithm contracts](docs/algorithms.md), decisions, plans, status | Primary agent |

## Commands

For app work use Node 24, Git and Python 3.11+ with pip. `npm ci` [prepares the pinned WebAssembly module](DEVELOPMENT.md#development). Agent setup checks only need Python 3.11+ and Git.

| Check | Command | Run when |
| --- | --- | --- |
| Types | `npm run typecheck` | Any TypeScript change |
| Unit tests | `npm run test:unit` | Logic in `src/flow`, `src/analysis`, `src/measurement`, `src/geometry`, `src/media` |
| Chrome tests | `npx playwright test --workers=1` (or `npm run test:e2e` to regenerate the fixture first) | UI, import, playback or worker changes |
| Sandbox integration | [Build and verification checklist](docs/plans/sandbox-engine.md) | Engine pin, bridge, native host or workflow exchange changes |
| Production build | `npm run build` | Before merging any app change |
| Public reference | `npx vitest run tests/reference` | Measurement or timing changes |
| [Agent setup](docs/agents/workflow.md#maintain-this-setup) | `python -B tools/agent_config/generate.py --check`, `python -B tools/agent_config/verify.py`, `python tools/check_agents.py`, `python -B -m unittest discover -s tools -p 'test_*.py'`, `git diff --check` | Agent instructions, roles, skills or checker |

In this repository, “launch SmartFlow” means run `npm.cmd run smartflow` here to open the local SmartSmash browser editor. For the [native Windows editor](DEVELOPMENT.md#native-smartflow-editor), run `npm.cmd run smartflow:desktop`.

Run, preview, Android, R&D viewer and benchmark commands are in the [development guide](DEVELOPMENT.md#development). `python tools/project.py check` combines the Git whitespace, type and unit checks. [Local workflows](docs/local-setup.md#verify-a-change) Keep the README current when commands change.

## Implementation and verification

- Define the observable user outcome. Use the app's normal entry point and preserve behavior outside the requested change.
- For every change that touches the UI, the primary agent must assign the UI work to the `developer` subagent using its [UI instructions](docs/agents/project.md#ui). This applies to design, layout, styling, user-facing copy, interactions, accessibility, and interface bug fixes, including the UI portion of larger changes. If the client cannot select a named role, supply its instructions directly to the assigned agent or separate session.
- Keep UI, app rules, and persistence separate where their responsibilities differ. Reuse existing contracts and conventions. Record decisions that constrain later work in `docs/decisions/`.
- Keep secrets, private data, local footage (`dataset/`) and generated output (`.tmp/`, `dist/`, test reports) out of Git. Document needed configuration using example values.
- Run the smallest meaningful checks for the affected behavior from [Commands](#commands). Record verified milestone changes and handoff blockers in [current status](docs/status.md).

## Project roles

Use the [project instructions](docs/agents/project.md) for role assignments. Check C++ changes with [clang-format](tools/agent_config/README.md#format-c-code).

<!-- shared-agents:start -->
## Working rules

Work solo by default. Keep planning and reviews read-only. Before edits, the primary checks [overlap](docs/agents/workflow.md#overlapping-tasks) and [acquires a task branch](docs/agents/workflow.md#task-worktrees) via [task_worktree.py](tools/task_worktree.py). Keep one writer per worktree. Pause unfinished tasks. Release clean checkouts for reuse. Only the primary delegates, integrates, runs final [checks](#commands) and performs authorized [Git operations](#git-and-delegation). Push only authorized task branches. Merging into main requires separate authorization and the pushed task branch.

- [implement](.agents/skills/smartsmash-implement/SKILL.md) features and fixes. Demonstrate the expected test failure first, then pass the same test and refactor.
- [test](.agents/skills/smartsmash-test/SKILL.md) uncertain behavior. Assign an independent read-only `tester` when important uncertainty remains after routine checks.
- [review](.agents/skills/smartsmash-review/SKILL.md) the integrated diff and evidence. Require an independent read-only `reviewer` for any risk below or when the diff exceeds five files or 200 changed lines. Exclude generated files from size counts. Otherwise reread the diff against the acceptance criteria and report no independent review.
- [orchestrate](.agents/skills/smartsmash-orchestrate/SKILL.md) dependent work, parallel assignments and handoffs. Delegate to a `developer` only when parallelism, isolation or better results outweigh briefing and integration costs.
- [explain](.agents/skills/smartsmash-explain/SKILL.md) system architecture, modules and code flows. When available, use Archify by default for local interactive diagrams. Honor text-only requests and save guides on request.

Reassess risk as work evolves. Require review regardless of size for changes to security or permissions, data storage or recovery, public contracts or file formats, concurrency or process control, module responsibilities or dependencies, agent safeguards or delegation. Include uncertain significant impacts. Never publish while required review is pending.

Use [restricted sessions](docs/agents/workflow.md#read-only-assignments) for testers and reviewers. Preserve user edits, credentials and local settings. Report checks, results and gaps. Add [usage](docs/agents/workflow.md#report-task-usage) for multi-agent work, benchmarks or on request.
<!-- shared-agents:end -->

## Git and delegation

- Use focused topic branches. The owner has authorized committing and pushing to `origin`, the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). Verify the remote URL before pushing.
- After each completed change, run the applicable checks and review `git diff --cached` and `git diff --cached --check` before committing. Add a `Branch: <branch-name>` trailer to the commit message using the current branch name.
- Push each commit to its matching branch on `origin` before starting the next change. Use `git push --set-upstream origin HEAD` on the first push of a branch and `git push origin HEAD` on subsequent pushes. Verify the remote branch points to the pushed commit.
- Once the task, applicable checks and required independent review are complete, merge the topic branch directly into the latest `main` and push `main` to `origin`. The agent owns verification and proceeds without waiting for owner review or manual testing. Verify that `origin/main` points to the pushed commit and report the branch, commit SHA, and GitHub commit link. If a merge or push is blocked, report the branch, local commit SHA, and Git error.
- The primary agent owns shared contracts, dependency manifests, integration and final validation. Verify the destination and commits before pushing. Never force-push or overwrite remote work.
