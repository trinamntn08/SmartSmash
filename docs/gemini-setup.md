# SmartSmash Gemini setup

Open the Git root in Antigravity (IDE, desktop app, or `agy` CLI) and start a fresh session to pick up repository guidance. Antigravity reuses the same root [AGENTS.md](../AGENTS.md) and `.agents/skills/` workflows as [Codex setup](codex-setup.md), and discovers project subagents from the workspace plugin [`.agents/plugins/smartsmash/`](../.agents/plugins/smartsmash/plugin.json).

## Shared files reused across Codex, Gemini and Claude Code

- **Repository instructions**: [AGENTS.md](../AGENTS.md) is loaded directly by both Codex and Antigravity, so no duplicate `GEMINI.md` rules file is maintained. Claude Code imports it from [CLAUDE.md](../CLAUDE.md).
- **Project skills**: [`smartsmash-deliver-feature`](../.agents/skills/smartsmash-deliver-feature/SKILL.md) and [`smartsmash-review-change`](../.agents/skills/smartsmash-review-change/SKILL.md) in `.agents/skills/` are shared by Codex and Antigravity without duplication. Claude Code uses thin wrappers in `.claude/skills/`.
- **Project roles**: `ui-builder`, `domain-builder`, and `change-reviewer` reuse the same names, descriptions, and instructions defined in [Codex setup](codex-setup.md#custom-agents) and [Claude Code setup](claude-setup.md#custom-agents).

## Custom agents

| Role | Gemini definition | Codex source | Tool scope |
| --- | --- | --- | --- |
| `ui-builder` | [`.agents/plugins/smartsmash/agents/ui-builder.md`](../.agents/plugins/smartsmash/agents/ui-builder.md) | [`ui-builder.toml`](../.codex/agents/ui-builder.toml) | `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task`, `search_web` |
| `domain-builder` | [`.agents/plugins/smartsmash/agents/domain-builder.md`](../.agents/plugins/smartsmash/agents/domain-builder.md) | [`domain-builder.toml`](../.codex/agents/domain-builder.toml) | `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task`, `search_web` |
| `change-reviewer` | [`.agents/plugins/smartsmash/agents/change-reviewer.md`](../.agents/plugins/smartsmash/agents/change-reviewer.md) | [`change-reviewer.toml`](../.codex/agents/change-reviewer.toml) | `read_file`, `run_command`, `manage_task` (read-only by instruction and without file-edit tools) |

For any change that touches the UI, assign the UI portion to `ui-builder` under the [repository instructions](../AGENTS.md#implementation-and-verification). When assigning work, provide the role, baseline, owned paths, acceptance criteria, and expected checks. If the client cannot launch `ui-builder`, the primary agent follows its instructions directly. Use the built-in `browser` subagent when live browser verification is needed.

## Verify changes to this setup

- Parse `plugin.json`, `.codex/agents/*.toml`, and `.agents/plugins/smartsmash/agents/*.md` frontmatter, confirm each Gemini agent's `name`, `description`, and body instructions match its `.codex/agents/*.toml` and `.claude/agents/*.md` counterparts, check repository links, and run `git diff --cached --check` after staging.
- In a fresh Antigravity session, check that `AGENTS.md`, both `.agents/skills/` workflows, and the `smartsmash` plugin subagents are discovered.
