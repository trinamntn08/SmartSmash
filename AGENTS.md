# SmartSmash repository instructions

Codex, Antigravity, Gemini CLI and Claude Code share these instructions. [Codex setup](docs/codex-setup.md) · [Gemini setup](docs/gemini-setup.md) · [Claude Code setup](docs/claude-setup.md)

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
| `src/flow/` | Portable graph engine for consumer-defined nodes and schemas | `domain-builder` |
| `src/measurement/`, `src/geometry/` | Timing, flight geometry, smash speed, ranking, projective math | `domain-builder` |
| `src/media/` | Recording sources, frame readers, media worker and contracts | `domain-builder` |
| `tests/unit/`, `tests/reference/` | Vitest suites | Builder or assigned `tdd-engineer` |
| `tests/e2e/` | Playwright Chrome specs | Builder or assigned `tdd-engineer` |
| `tests/fixtures/` | Shared timing, geometry, measurement and browser fixtures, and the portable flow consumer | Builder or assigned `tdd-engineer` |
| `scripts/` | Fixtures, model preparation, benchmarks and the Android build. `scripts/rd/` holds the native R&D viewer and the SmartFlow launcher | Primary agent |
| `android/` | Gradle project for the offline Android preview | Primary agent |
| `integrations/project-starter/`, `tools/` | Agent checks, optional [local workflows and document tooling](docs/local-setup.md) | Primary agent |
| Agent configuration, `docs/` | [Architecture](docs/architecture.md), [algorithm contracts](docs/algorithms.md), decisions, plans, status | Primary agent |

## Commands

For app work use Node 24 and install with `npm ci`. Agent setup checks only need Python 3.11+ and Git.

| Check | Command | Run when |
| --- | --- | --- |
| Types | `npm run typecheck` | Any TypeScript change |
| Unit tests | `npm run test:unit` | Logic in `src/flow`, `src/analysis`, `src/measurement`, `src/geometry`, `src/media` |
| Chrome tests | `npx playwright test --workers=1` (or `npm run test:e2e` to regenerate the fixture first) | UI, import, playback or worker changes |
| Production build | `npm run build` | Before merging any app change |
| Public reference | `npx vitest run tests/reference` | Measurement or timing changes |
| [Agent setup](docs/agents/workflow.md#maintain-this-setup) | `python tools/check_agents.py`, `python -B -m unittest discover -s tools -p 'test_check_agents.py'`, `git diff --check` | Agent instructions, roles, skills or checker |

In this repository, “launch SmartFlow” means run `npm.cmd run smartflow` here to open the local SmartSmash workflow editor.

Run, preview, Android, R&D viewer and benchmark commands are in the [development guide](DEVELOPMENT.md#development). `python tools/project.py check` combines the Git whitespace, type and unit checks. [Local workflows](docs/local-setup.md#verify-a-change) Keep the README current when commands change.

## Implementation and verification

- Define the observable user outcome. Use the app's normal entry point and preserve behavior outside the requested change.
- For every change that touches the UI, the primary agent must assign the UI work to the `ui-builder` subagent ([roles](#project-roles)). This applies to design, layout, styling, user-facing copy, interactions, accessibility, and interface bug fixes, including the UI portion of larger changes. If the client cannot select a named role, supply its instructions directly to the assigned agent or separate session.
- Keep UI, app rules, and persistence separate where their responsibilities differ. Reuse existing contracts and conventions. Record decisions that constrain later work in `docs/decisions/`.
- Keep secrets, private data, local footage (`dataset/`) and generated output (`.tmp/`, `dist/`, test reports) out of Git. Document needed configuration using example values.
- Run the smallest meaningful checks for the affected behavior from [Commands](#commands). Record verified milestone changes and handoff blockers in [current status](docs/status.md).

## Project roles

<!-- shared-agents:start -->
Use the [project-specific instructions](docs/agents/project.md) for role assignments, platform checks and examples.

| Role | Assign | Codex | Antigravity | Gemini CLI | Claude Code |
| --- | --- | --- | --- | --- | --- |
| `ui-builder` | All UI work, including copy, accessibility and interaction fixes | [.toml](.codex/agents/ui-builder.toml) | [.md](.agents/plugins/smartsmash/agents/ui-builder.md) | [.md](.gemini/agents/ui-builder.md) | [.md](.claude/agents/ui-builder.md) |
| `domain-builder` | Domain logic, graph execution, integrations and persistence | [.toml](.codex/agents/domain-builder.toml) | [.md](.agents/plugins/smartsmash/agents/domain-builder.md) | [.md](.gemini/agents/domain-builder.md) | [.md](.claude/agents/domain-builder.md) |
| `tdd-engineer` | Shared acceptance tests, reproductions and fixtures | [.toml](.codex/agents/tdd-engineer.toml) | [.md](.agents/plugins/smartsmash/agents/tdd-engineer.md) | [.md](.gemini/agents/tdd-engineer.md) | [.md](.claude/agents/tdd-engineer.md) |
| `graph-tester` | Read-only checks of graph execution and host boundaries | [.toml](.codex/agents/graph-tester.toml) | [.md](.agents/plugins/smartsmash/agents/graph-tester.md) | [.md](.gemini/agents/graph-tester.md) | [.md](.claude/agents/graph-tester.md) |
| `workspace-tester` | Read-only checks of editing, feedback and workspace restore | [.toml](.codex/agents/workspace-tester.toml) | [.md](.agents/plugins/smartsmash/agents/workspace-tester.md) | [.md](.gemini/agents/workspace-tester.md) | [.md](.claude/agents/workspace-tester.md) |
| `change-reviewer` | Read-only review of an assigned diff and its evidence | [.toml](.codex/agents/change-reviewer.toml) | [.md](.agents/plugins/smartsmash/agents/change-reviewer.md) | [.md](.gemini/agents/change-reviewer.md) | [.md](.claude/agents/change-reviewer.md) |

- Assign all UI work to `ui-builder` and domain work to `domain-builder`. Split mixed changes by ownership. For each feature or fix, the primary agent assigns development to a builder subagent and independent review to a different `change-reviewer` subagent. If delegation is unavailable, use separate agent sessions.
- For every feature or bug fix, write or extend a test, confirm that it fails for the expected reason, make it pass, refactor and rerun it. Give the independent reviewer the failing and passing commands and results.
- Anyone who authored tests, implementation or integration changes is ineligible to review that change. If no independent reviewer is available, prepare a handoff and keep review pending. Resolve findings and obtain independent review of the final diff before publication.
- Give each worker the baseline, dependencies, exclusive files or read-only scope, acceptance criteria, compatibility requirements and checks. Only the primary agent delegates, integrates, runs final validation and performs Git writes.
- Use [exploratory testing](docs/agents/workflow.md#exploratory-testing) for risky changes. Use both testers when graph behavior and workspace interactions change together. Keep the candidate stable and give testers separate disposable data.
- Keep each role's name, description and instruction body identical in all four formats. Regenerate all four definitions together from the [shared source](docs/agents/workflow.md#maintain-this-setup). Inherit the active session model.
- Use [orchestration](.agents/skills/smartsmash-orchestrate/SKILL.md) for dependent assignments, testing campaigns and handoffs. Shared skills also cover [delivery](.agents/skills/smartsmash-deliver-feature/SKILL.md), [TDD](.agents/skills/smartsmash-tdd/SKILL.md) and [review](.agents/skills/smartsmash-review-change/SKILL.md). Claude Code uses thin wrappers in `.claude/skills/` with matching names and descriptions.
<!-- shared-agents:end -->

## Git and delegation

- Use focused topic branches. The owner has authorized committing and pushing to `origin`, the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). Verify the remote URL before pushing.
- After each completed change, run the applicable checks and review `git diff --cached` and `git diff --cached --check` before committing. Add a `Branch: <branch-name>` trailer to the commit message using the current branch name.
- Push each commit to its matching branch on `origin` before starting the next change. Use `git push --set-upstream origin HEAD` on the first push of a branch and `git push origin HEAD` on subsequent pushes. Verify the remote branch points to the pushed commit.
- Once the task, applicable checks and required independent review are complete, merge the topic branch directly into the latest `main` and push `main` to `origin`. The agent owns verification and proceeds without waiting for owner review or manual testing. Verify that `origin/main` points to the pushed commit and report the branch, commit SHA, and GitHub commit link. If a merge or push is blocked, report the branch, local commit SHA, and Git error.
- The primary agent owns shared contracts, dependency manifests, integration and final validation. Verify the destination and commits before pushing. Never force-push or overwrite remote work.
