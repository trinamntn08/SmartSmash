# Reuse the SmartFlow Sandbox agent setup

## Outcome

SmartSmash contributors can use the same six roles and four workflows in Codex, Antigravity, Gemini CLI and Claude Code. The source is [SmartFlow-Sandbox at 1b162b8](https://github.com/trinamntn08/SmartFlow-Sandbox/tree/1b162b84be5fd93cc80aefdd4bf8dc5356149ada). Its [provenance](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/1b162b84be5fd93cc80aefdd4bf8dc5356149ada/docs/provenance.md#coding-agent-setup) traces the original roles to SmartSmash and the coordination workflow to SmartScene.

## Scope and acceptance criteria

Reuse the role names, client formats, tool lists, test-first cycle, independent testing and review, and setup checks. Keep the SmartSmash skill prefix, repository map, app checks, credential exclusions and publication rules. The setup must work from a standalone checkout. No app, media or SDK changes are in scope.

## Steps and dependencies

1. Compare both checkouts. Run the source checker and its regression tests, then check the existing SmartSmash setup against the expected roles and skills.
2. Adapt the shared rules, skills and client definitions together. Use SmartSmash entry points and tests in place of native Sandbox build instructions.
3. Check all four formats, links, overrides and wrapper targets. Verify client discovery where installed and run the same source checks in CI.

## Verification

The source passed its setup check and all 16 regression tests. On SmartSmash the initial role check reported missing `graph-tester`, `workspace-tester` and `tdd-engineer`. The skills check reported missing `smartsmash-orchestrate` and `smartsmash-tdd`.

Two SmartSmash regression tests initially failed. The checker accepted removal of the Android `.jks` read restriction and followed links in personal Claude instructions. It now checks SmartSmash's credential patterns and skips personal overrides, other worktrees and private mockups.

On a clean copy of the staged files, `python -B -m unittest discover -s tools -p 'test_check_agents.py'` passed all 18 tests. `python tools/check_agents.py` verified all 24 role definitions, four shared skills and four Claude wrappers.

| Client | Observed result |
| --- | --- |
| Codex CLI 0.172.0-alpha.2 | Strict startup validation passed. In an isolated trusted profile, `codex debug prompt-input` included the shared rules and six role descriptions. The app server reported all four skills enabled with no discovery errors. |
| Gemini CLI 0.74.1 | In an isolated trusted profile, `gemini skills list` read both instruction files and the six agent files and listed all four skills as enabled. |
| Claude Code 2.1.358 | Both `claude plugin validate .claude/agents` and `claude plugin validate .claude/skills` passed. |
| Antigravity | The manifest and role definitions passed static checks. The `agy` CLI was unavailable. |

## Handoff

The primary agent integrated the configuration on `codex/reuse-smartflow-agents` from clean `main` at `76dfa77`. The [shared workflow](../agents/workflow.md) describes the checks for future changes. Client checks covered discovery or validation only. Live delegation and app behavior were outside this setup change.
