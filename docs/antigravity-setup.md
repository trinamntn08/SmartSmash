# Antigravity setup

## Get started

Read the [local role instructions](agents/project.md) and [repository map](../AGENTS.md#repository-map).

- Open the repository root in a fresh session. Trust the workspace to load the [plugin](../.agents/plugins/smartsmash/plugin.json).
- Check [shared rules](../AGENTS.md) and [Antigravity instructions](../GEMINI.md).

Assign all UI changes to the developer under the [project UI rule](../AGENTS.md#implementation-and-verification).

## Use the skills

- Implement a feature or fix with a failing test first using `smartsmash-implement`.
- Investigate uncertain behavior using `smartsmash-test`.
- Request independent review using `smartsmash-review`.
- Coordinate parallel work or handoffs using `smartsmash-orchestrate`.
- Ask for a visual explanation of a module, architecture or code flow. Select `smartsmash-explain` explicitly when needed.

## Read-only roles

- Assign `tester` or `reviewer` by name.
- They can read, search and report findings. They have no shell or editor.
- Give the reviewer [one complete brief](agents/workflow.md#read-only-assignments) and a diff file covering all changes, including new files.

## Verify the setup

- Run the [configuration checks](../AGENTS.md#commands). Confirm [three roles](../.agents/plugins/smartsmash/agents/) and [five skills](../.agents/skills/).
- **Optional CLI check** — Run `agy plugin validate .agents/plugins/smartsmash`, then `agy agents`.
- **Search check** — Ask `reviewer` to locate a known function. If it fails, check [tool names](../.agents/plugins/smartsmash/agents/reviewer.md) even if validation passed.

## See time and token use

- Use Antigravity's per-agent figures. Mark missing values unavailable. The local usage script only supports Codex and Claude Code.

[Shared workflow](agents/workflow.md) · [Task reports](agents/workflow.md#report-task-usage)
