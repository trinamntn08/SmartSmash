# SmartSmash Claude Code setup

Open the repository root and start a fresh session. [CLAUDE.md](../CLAUDE.md) imports [AGENTS.md](../AGENTS.md) and adds only client-specific guidance. See [Claude memory and imports](https://code.claude.com/docs/en/memory).

## Custom agents

The [six project roles](../AGENTS.md#project-roles) live in [.claude/agents/](../.claude/agents/). Use `/agents` to inspect them, then ask Claude to delegate by name with the baseline, owned paths, acceptance criteria and [checks](../AGENTS.md#commands). They inherit the session model. See [Claude subagents](https://code.claude.com/docs/en/sub-agents).

## Project skills

Both `/smartsmash-deliver-feature` and `/smartsmash-review-change` use `/smartsmash-tdd`. Assign a builder for each feature or bug fix and a separate read-only reviewer. If delegation is unavailable, use separate agent sessions. Use `/smartsmash-orchestrate` for shared acceptance tests and [exploratory testing](agents/workflow.md#exploratory-testing). Thin wrappers in [.claude/skills/](../.claude/skills/) load the shared workflows in [.agents/skills/](../.agents/skills/). Regenerate both from the [shared source](agents/workflow.md#maintain-this-setup). See [Claude skills](https://code.claude.com/docs/en/skills).

## Settings and verification

[.claude/settings.json](../.claude/settings.json) lists specific local checks and read-only Git commands for the Bash tool. Review these settings when trusting the workspace. Other commands use normal session permissions. The testers and reviewer operate read-only by instruction. Bash access can still modify files. See [Claude settings](https://code.claude.com/docs/en/settings).

The file reader denies the listed environment, PEM, key, Android signing and secrets paths. Shell access uses the session permissions. [Claude file permissions](https://code.claude.com/docs/en/permissions#read-and-edit)

On Windows, run npm scripts from Git Bash or use `npm.cmd` from PowerShell. Personal overrides belong in ignored `CLAUDE.local.md` or `.claude/settings.local.json`.

For optional setup, handoff and document workflows, load the [Project Starter plugin](local-setup.md).

Run the [setup checks](agents/workflow.md#maintain-this-setup). Validate the directories with `claude plugin validate .claude/agents` and `claude plugin validate .claude/skills`. In a fresh Claude session, use `/memory`, `/agents` and the skill menu to verify imported guidance, six roles and four skills.

[Source and verification](plans/agent-setup.md)
