@AGENTS.md

## Claude Code

The repository rules above are shared with Codex and Gemini. Keep project rules in `AGENTS.md` and put only Claude Code specifics here. [Claude Code setup](docs/claude-setup.md)

- Project roles are subagents in `.claude/agents/`. Launch them with the Agent tool by name (`ui-builder`, `domain-builder`, `change-reviewer`). UI work goes to `ui-builder` as required above.
- Project skills are `/smartsmash-deliver-feature` and `/smartsmash-review-change`. They wrap the shared workflows in `.agents/skills/`.
- On Windows, the Bash tool uses Git Bash. Run the shared npm scripts. [Commands](AGENTS.md#commands)
- Personal overrides go in `CLAUDE.local.md` or `.claude/settings.local.json`. Both are ignored by Git.
