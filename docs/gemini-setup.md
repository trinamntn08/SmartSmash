# SmartSmash Gemini and Antigravity setup

Open the repository root and start a fresh session. [AGENTS.md](../AGENTS.md) is the shared source of project rules. [GEMINI.md](../GEMINI.md) imports it for Gemini CLI using `@./AGENTS.md`. See [Gemini context imports](https://geminicli.com/docs/cli/gemini-md/).

For each new feature or bug fix, assign a builder and a different read-only reviewer. Use separate subagents or separate agent sessions. The delivery and review workflows both use [smartsmash-tdd](../.agents/skills/smartsmash-tdd/SKILL.md) for test-first development and independent review.

## Custom agents

### Gemini CLI

The [six project roles](../AGENTS.md#project-roles) live in [.gemini/agents/](../.gemini/agents/). They share names, descriptions and instructions with the other clients, with Gemini-specific tool names. Models inherit the main session. Use `/agents` to inspect available roles and `/memory show` to inspect loaded guidance. See [Gemini CLI subagents](https://geminicli.com/docs/core/subagents/).

The four workflows live in [.agents/skills/](../.agents/skills/). Use [smartsmash-orchestrate](../.agents/skills/smartsmash-orchestrate/SKILL.md) to coordinate shared tests and separate graph and workspace checks. Run `gemini skills list` in a trusted checkout. An untrusted checkout skips project agents and skills. See [Gemini skills](https://geminicli.com/docs/cli/skills/).

### Antigravity

The workspace plugin [.agents/plugins/smartsmash/](../.agents/plugins/smartsmash/plugin.json) contains the same six roles. Shared skills remain in `.agents/skills/`. Antigravity also reads root workspace guidance. See [customization discovery](https://antigravity.google/docs/customization-discovery/).

Inspect discovered customizations in a fresh session. Use the built-in `browser` subagent for live browser checks when available. Where the CLI is installed, validate the plugin with `agy plugin validate .agents/plugins/smartsmash` and inspect agents with `agy agents`. These are workspace roles intended for use in this checkout. See [plugin authoring and validation](https://antigravity.google/docs/build-plugins).

## Verify the setup

Run the [setup checks](agents/workflow.md#maintain-this-setup). Assign a role its baseline, owned paths, acceptance criteria and [checks](../AGENTS.md#commands). The testers and reviewer operate read-only by instruction. Shell commands retain session permissions.

[Source and verification](plans/agent-setup.md)
