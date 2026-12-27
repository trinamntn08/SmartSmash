@AGENTS.md

## Claude Code

Use the shared repository rules above. Assign roles from `.claude/agents/` by name with the Agent tool. For each feature and bug fix, use a builder and a separate reviewer. The commands `/smartsmash-orchestrate`, `/smartsmash-deliver-feature`, `/smartsmash-tdd` and `/smartsmash-review-change` wrap the shared skills in `.agents/skills/`.

Use the shared npm scripts. On Windows the Bash tool uses Git Bash. See [Claude setup](docs/claude-setup.md). Keep personal settings in ignored `CLAUDE.local.md` or `.claude/settings.local.json`.
