# SmartSmash repository instructions

Codex, Antigravity and Claude Code share these instructions. [Codex setup](docs/codex-setup.md) · [Antigravity setup](docs/antigravity-setup.md) · [Claude Code setup](docs/claude-setup.md)

## Start here

- Check `git status --short --branch` and confirm the intended baseline. Preserve existing edits and worktree state. For a handoff involving a remote branch or pull request, verify the relevant upstream ref and commit before continuing.
- Read [current status](docs/status.md) and [project goals](GOALS.md) before changing app behavior. Apply any closer `AGENTS.md` in the directories you edit.
- Follow the [shared workflow](docs/agents/workflow.md) for implementation and review. Use [PLANS.md](PLANS.md) for work with dependent steps, shared contracts, or data migrations. Keep simple fixes proportional to their scope.

## Repository map

| Path | Contents | Role |
| --- | --- | --- |
| `src/review/` | React components, hooks, `src/review/styles.css`, recording import and playback workflows | `ui-builder` |
| `src/rd-pipeline/` | Local SmartFlow workspace, served from `rd-pipeline.html` | `ui-builder` |
| `src/analysis/` | Court detection, player tracking and rally analysis, including their workers, badminton stage definitions, presets, host contracts and browser flow adapter | `domain-builder` |
| `src/flow/` | TypeScript bridge to the pinned Sandbox WebAssembly coordinator, host contracts, worker dispatch and result cache | `domain-builder` |
| `integrations/smartflow-desktop/` | Windows Qt host, recording controls and inspector behavior | `ui-builder` for UI, `domain-builder` for worker integration, primary for the [dependency lock](integrations/smartflow-desktop/sandbox.lock.json) and build |
| `src/measurement/`, `src/geometry/` | Timing, flight geometry, smash speed, ranking, projective math | `domain-builder` |
| `src/media/` | Recording sources, frame readers, media worker and contracts | `domain-builder` |
| `tests/unit/`, `tests/reference/` | Vitest suites | Builder or assigned `tdd-engineer` |
| `tests/e2e/` | Playwright Chrome specs | Builder or assigned `tdd-engineer` |
| `tests/fixtures/` | Shared timing, geometry, measurement and browser fixtures, and the portable flow consumer | Builder or assigned `tdd-engineer` |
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
| [Agent setup](docs/agents/workflow.md#maintain-this-setup) | `python tools/check_agents.py`, `python -B -m unittest discover -s tools -p 'test_*.py'`, `git diff --check` | Agent instructions, roles, skills or checker |

In this repository, “launch SmartFlow” means run `npm.cmd run smartflow` here to open the local SmartSmash browser editor. For the [native Windows editor](DEVELOPMENT.md#native-smartflow-editor), run `npm.cmd run smartflow:desktop`.

Run, preview, Android, R&D viewer and benchmark commands are in the [development guide](DEVELOPMENT.md#development). `python tools/project.py check` combines the Git whitespace, type and unit checks. [Local workflows](docs/local-setup.md#verify-a-change) Keep the README current when commands change.

## Implementation and verification

- Define the observable user outcome. Use the app's normal entry point and preserve behavior outside the requested change.
- For every change that touches the UI, the primary agent must assign the UI work to the `ui-builder` subagent ([roles](#project-roles)). This applies to design, layout, styling, user-facing copy, interactions, accessibility, and interface bug fixes, including the UI portion of larger changes. If the client cannot select a named role, supply its instructions directly to the assigned agent or separate session.
- Keep UI, app rules, and persistence separate where their responsibilities differ. Reuse existing contracts and conventions. Record decisions that constrain later work in `docs/decisions/`.
- Keep secrets, private data, local footage (`dataset/`) and generated output (`.tmp/`, `dist/`, test reports) out of Git. Document needed configuration using example values.
- Run the smallest meaningful checks for the affected behavior from [Commands](#commands). Record verified milestone changes and handoff blockers in [current status](docs/status.md).

## Project roles

<!-- shared-agents:start -->
[Choose the workflow](docs/agents/workflow.md#choose-the-workflow) by impact. For a standalone documentation edit that preserves meaning, such as a README typo, the primary agent works alone. Run the applicable checks and follow the Git rules. UI copy still belongs to `ui-builder`.

Before editing for any task that changes the repository, the primary agent creates and switches to a dedicated task branch. Continue on that branch when resuming the same task. After completing the applicable verification and review, commit and push the task branch. Publish task changes to `main` only by merging the pushed task branch, following the [project Git rules](#git-and-delegation) and the user's authorization.

At the end of every task, including read-only work, the primary agent runs `python -B tools/agent_usage.py --codex --task` in Codex or `python -B tools/agent_usage.py --task` in Claude Code. Include [task usage](docs/agents/workflow.md#report-task-usage) in the final reply. Show time and new input, cached input and output tokens for the primary agent and each worker, including separate launcher results. Mark missing measurements unavailable.

| Role | Assign | Codex | Antigravity | Claude Code |
| --- | --- | --- | --- | --- |
| `ui-builder` | All UI work, including copy, accessibility and interaction fixes | [.toml](.codex/agents/ui-builder.toml) | [.md](.agents/plugins/smartsmash/agents/ui-builder.md) | [.md](.claude/agents/ui-builder.md) |
| `domain-builder` | Domain logic, APIs, integrations and data storage | [.toml](.codex/agents/domain-builder.toml) | [.md](.agents/plugins/smartsmash/agents/domain-builder.md) | [.md](.claude/agents/domain-builder.md) |
| `tdd-engineer` | Shared acceptance tests, reproductions and fixtures | [.toml](.codex/agents/tdd-engineer.toml) | [.md](.agents/plugins/smartsmash/agents/tdd-engineer.md) | [.md](.claude/agents/tdd-engineer.md) |
| `domain-tester` | Read-only checks of business rules, data integrity and integrations | [.toml](.codex/read-only/domain-tester.toml) | [.md](.agents/plugins/smartsmash/agents/domain-tester.md) | [.md](.claude/agents/domain-tester.md) |
| `ui-tester` | Read-only checks of interactions, feedback and accessibility | [.toml](.codex/read-only/ui-tester.toml) | [.md](.agents/plugins/smartsmash/agents/ui-tester.md) | [.md](.claude/agents/ui-tester.md) |
| `change-reviewer` | Read-only review of an assigned diff and its evidence | [.toml](.codex/read-only/change-reviewer.toml) | [.md](.agents/plugins/smartsmash/agents/change-reviewer.md) | [.md](.claude/agents/change-reviewer.md) |

- For C++ sources and headers, [check changed lines with clang-format](tools/agent_config/README.md#format-c-code) before review. Follow the project's style and version. Keep unrelated lines, generated files and third-party code untouched.
- For every feature or bug fix, assign a builder to follow [TDD](.agents/skills/smartsmash-tdd/SKILL.md) and demonstrate the expected test failure before implementation. Require independent [review](.agents/skills/smartsmash-review-change/SKILL.md) of the final diff and test results before publication, except for a [very small fix](docs/agents/workflow.md#choose-the-workflow). Do not count a contributor's own check as a review.
- Use [delivery](.agents/skills/smartsmash-deliver-feature/SKILL.md) for focused work and [orchestration](.agents/skills/smartsmash-orchestrate/SKILL.md) for risky or dependent work, testing campaigns and handoffs. Follow the [repository map](#repository-map) for ownership and the [project instructions](docs/agents/project.md) for checks. Only the primary agent delegates, integrates, runs final validation and performs Git writes.
- Launch testers and reviewers with [read-only access](docs/agents/workflow.md#read-only-assignments). In Codex use `python -B tools/run_read_only.py --usage <role> "<assignment>"` in a separate session. Never substitute a writable agent. The primary agent runs trials requiring writes or UI control.
- Follow the [shared configuration procedure](docs/agents/workflow.md#maintain-this-setup). In projects with a release lock, run `python -B tools/agent_config/verify.py` and make shared changes in the private template. Keep role names, descriptions and instructions identical. Leave model selection to the client.
<!-- shared-agents:end -->

## Git and delegation

- Use focused topic branches. The owner has authorized committing and pushing to `origin`, the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). Verify the remote URL before pushing.
- After each completed change, run the applicable checks and review `git diff --cached` and `git diff --cached --check` before committing. Add a `Branch: <branch-name>` trailer to the commit message using the current branch name.
- Push each commit to its matching branch on `origin` before starting the next change. Use `git push --set-upstream origin HEAD` on the first push of a branch and `git push origin HEAD` on subsequent pushes. Verify the remote branch points to the pushed commit.
- Once the task, applicable checks and required independent review are complete, merge the topic branch directly into the latest `main` and push `main` to `origin`. The agent owns verification and proceeds without waiting for owner review or manual testing. Verify that `origin/main` points to the pushed commit and report the branch, commit SHA, and GitHub commit link. If a merge or push is blocked, report the branch, local commit SHA, and Git error.
- The primary agent owns shared contracts, dependency manifests, integration and final validation. Verify the destination and commits before pushing. Never force-push or overwrite remote work.
