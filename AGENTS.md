# SmartSmash repository instructions

Codex, Gemini (Antigravity) and Claude Code share these instructions. [Codex setup](docs/codex-setup.md) · [Gemini setup](docs/gemini-setup.md) · [Claude Code setup](docs/claude-setup.md)

## Start here

- Check `git status --short --branch` and confirm the intended baseline. Preserve existing edits and worktree state. For a handoff involving a remote branch or pull request, verify the relevant upstream ref and commit before continuing.
- Read [current status](docs/status.md) and [project goals](GOALS.md) before changing app behavior. Apply any closer `AGENTS.md` in the directories you edit.
- Use [PLANS.md](PLANS.md) for work with dependent steps, shared contracts, or data migrations. Keep simple fixes proportional to their scope.

## Repository map

| Path | Contents | Role |
| --- | --- | --- |
| `src/review/` | React components, hooks, `styles.css`, recording import and playback workflows | `ui-builder` |
| `src/rd-pipeline/` | Local SmartFlow workspace, served from `rd-pipeline.html` | `ui-builder` |
| `src/analysis/` | Court detection, player tracking and rally analysis, including their workers, badminton stage definitions, presets, host contracts and browser flow adapter | `domain-builder` |
| `src/flow/` | Portable graph engine for consumer-defined nodes and schemas | `domain-builder` |
| `src/measurement/`, `src/geometry/` | Timing, flight geometry, smash speed, ranking, projective math | `domain-builder` |
| `src/media/` | Recording sources, frame readers, media worker and contracts | `domain-builder` |
| `tests/unit/`, `tests/reference/` | Vitest suites | Owner of the code under test |
| `tests/e2e/` | Playwright Chrome specs | Owner of the journey under test |
| `tests/fixtures/` | Shared timing, geometry, measurement and browser fixtures, and the portable flow consumer | Owner of the code under test |
| `scripts/` | Fixtures, model preparation, benchmarks and the Android build. `scripts/rd/` holds the native R&D viewer and the SmartFlow launcher | Primary agent |
| `android/` | Gradle project for the offline Android preview | Primary agent |
| `integrations/project-starter/`, `tools/` | Optional [local workflows and document tooling](docs/local-setup.md) | Primary agent |
| `docs/` | [Architecture](docs/architecture.md), [algorithm contracts](docs/algorithms.md), decisions, plans, status | Primary agent |

## Commands

Node 24 is required. Install with `npm ci`. The checks used to verify milestones are:

| Check | Command | Run when |
| --- | --- | --- |
| Types | `npm run typecheck` | Any TypeScript change |
| Unit tests | `npm run test:unit` | Logic in `src/flow`, `src/analysis`, `src/measurement`, `src/geometry`, `src/media` |
| Chrome tests | `npx playwright test --workers=1` (or `npm run test:e2e` to regenerate the fixture first) | UI, import, playback or worker changes |
| Production build | `npm run build` | Before merging any app change |
| Public reference | `npx vitest run tests/reference` | Measurement or timing changes |

In this repository, “launch SmartFlow” means run `npm.cmd run smartflow` here to open the local SmartSmash workflow editor.

Run, preview, Android, R&D viewer and benchmark commands are in the [README](README.md#development). `python tools/project.py check` combines the Git whitespace, type and unit checks. [Local workflows](docs/local-setup.md#verify-a-change) Keep the README current when commands change.

## Implementation and verification

- Define the observable user outcome. Use the app's normal entry point and preserve behavior outside the requested change.
- For every change that touches the UI, the primary agent must assign the UI work to the `ui-builder` subagent ([roles](#project-roles)). This applies to design, layout, styling, user-facing copy, interactions, accessibility, and interface bug fixes, including the UI portion of larger changes. If the client cannot launch the role, the primary agent follows its instructions directly.
- Keep UI, app rules, and persistence separate where their responsibilities differ. Reuse existing contracts and conventions. Record decisions that constrain later work in `docs/decisions/`.
- Keep secrets, private data, local footage (`dataset/`) and generated output (`.tmp/`, `dist/`, test reports) out of Git. Document needed configuration using example values.
- Run the smallest meaningful checks for the affected behavior from [Commands](#commands). Record verified milestone changes and handoff blockers in [current status](docs/status.md).

## Project roles

| Role | Assign | Codex | Gemini | Claude Code |
| --- | --- | --- | --- | --- |
| `ui-builder` | All UI work (required) | [toml](.codex/agents/ui-builder.toml) | [md](.agents/plugins/smartsmash/agents/ui-builder.md) | [md](.claude/agents/ui-builder.md) |
| `domain-builder` | App rules, analysis, media and persistence boundaries | [toml](.codex/agents/domain-builder.toml) | [md](.agents/plugins/smartsmash/agents/domain-builder.md) | [md](.claude/agents/domain-builder.md) |
| `change-reviewer` | Read-only review of an assigned diff | [toml](.codex/agents/change-reviewer.toml) | [md](.agents/plugins/smartsmash/agents/change-reviewer.md) | [md](.claude/agents/change-reviewer.md) |

- Each role has one definition per client. Keep the `name`, `description` and instruction text identical across all three. Use client-specific fields for settings such as tool lists. Change all three definitions in the same commit.
- Shared skills live in `.agents/skills/`. Claude Code reaches them through thin wrappers in `.claude/skills/` whose `name` and `description` must match the shared skill.

## Git and delegation

- Use focused topic branches. The owner has authorized committing and pushing to `origin`, the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). Verify the remote URL before pushing.
- After each completed change, run the applicable checks and review `git diff --cached` and `git diff --cached --check` before committing. Add a `Branch: <branch-name>` trailer to the commit message using the current branch name.
- Push each commit to its matching branch on `origin` before starting the next change. Use `git push --set-upstream origin HEAD` on the first push of a branch and `git push origin HEAD` on subsequent pushes. Verify the remote branch points to the pushed commit.
- Once the task is complete and the applicable checks pass, merge the topic branch directly into the latest `main` and push `main` to `origin`. The agent owns verification and proceeds without waiting for owner review or manual testing. Verify that `origin/main` points to the pushed commit and report the branch, commit SHA, and GitHub commit link. If a merge or push is blocked, report the branch, local commit SHA, and Git error.
- When delegation is authorized, use the [project roles](#project-roles) for independent work. Assign specific paths, the baseline, acceptance criteria, and checks. The primary agent owns shared contracts, dependency manifests, integration, and final validation.
