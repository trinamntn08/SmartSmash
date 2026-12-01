# SmartSmash Claude Code setup

Open the Git root in Claude Code (CLI, desktop app or IDE extension) and start a fresh session. Claude Code loads `CLAUDE.md`, which imports `AGENTS.md` with `@AGENTS.md`. Codex, Gemini and Claude Code share the same repository rules. [Memory and imports](https://code.claude.com/docs/en/memory) · [Subagents](https://code.claude.com/docs/en/sub-agents) · [Skills](https://code.claude.com/docs/en/skills) · [Settings](https://code.claude.com/docs/en/settings)

Review `.claude/settings.json` and accept the workspace trust prompt to enable the project's preapproved commands. [Workspace trust](https://code.claude.com/docs/en/permissions#project-allow-rules-and-workspace-trust)

## Files

| File | Purpose |
| --- | --- |
| [CLAUDE.md](../CLAUDE.md) | Imports `AGENTS.md` and adds Claude Code specifics only. |
| [`.claude/agents/`](../.claude/agents/) | The three project roles as Claude Code subagents. |
| [`.claude/skills/`](../.claude/skills/) | Thin wrappers that point to the shared workflows in `.agents/skills/`. |
| [`.claude/settings.json`](../.claude/settings.json) | Preapproves listed checks and read-only Git commands. The `Read` rules block the listed credential file patterns in Claude Code's file reader. |
| `CLAUDE.local.md`, `.claude/settings.local.json` | Personal overrides, ignored by Git. |

## Custom agents

| Role | Claude Code definition | Tools |
| --- | --- | --- |
| `ui-builder` | [`.claude/agents/ui-builder.md`](../.claude/agents/ui-builder.md) | Read, Edit, Write, Bash, Glob, Grep, WebFetch, WebSearch |
| `domain-builder` | [`.claude/agents/domain-builder.md`](../.claude/agents/domain-builder.md) | Read, Edit, Write, Bash, Glob, Grep, WebFetch, WebSearch |
| `change-reviewer` | [`.claude/agents/change-reviewer.md`](../.claude/agents/change-reviewer.md) | Read, Glob, Grep, Bash (read-only by instruction) |

Subagents inherit the session model. Each role uses the same name, description and instructions across clients. For UI work, the primary session assigns `ui-builder` the baseline, owned paths, acceptance criteria and expected checks. [Codex roles](codex-setup.md#custom-agents) · [Gemini roles](gemini-setup.md#custom-agents) · [Project roles](../AGENTS.md#project-roles)

## Project skills

- `/smartsmash-deliver-feature` takes an agreed user journey through implementation and verification.
- `/smartsmash-review-change` reviews a change against its intended baseline and acceptance criteria.

Each wrapper in `.claude/skills/` keeps the shared skill's `name` and `description` and tells Claude to follow the shared `SKILL.md`. Edit the workflow itself in `.agents/skills/`.

For setup, handoffs, work briefs, and document tasks, load the optional Project Starter plugin for the session. [Local workflows and document tools](local-setup.md)

## Verify changes to this setup

- Confirm that each `.claude/agents/*.md` frontmatter parses and that its `name`, `description` and body match the Codex and Gemini definitions. Confirm that the skill wrappers match the shared skill frontmatter. Validate `.claude/settings.json` as JSON, check repository links, and run `git diff --cached --check` after staging.
- Run `claude plugin validate .claude/agents` and `claude plugin validate .claude/skills` to check both directories with Claude Code.
- Run `claude -p "/context all"` from the Git root to check that Claude Code loads `CLAUDE.md` and `AGENTS.md` and discovers all three project roles and both skills. In an interactive session, `/agents` lists the roles and typing `/smartsmash` shows both skills.
