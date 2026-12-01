# SmartSmash Codex setup

Open the Git root as a Codex project and start a fresh session to pick up repository guidance. Codex reads the root [AGENTS.md](../AGENTS.md) and applicable instructions on the path to the working directory. Trusted projects in supported clients load [.codex/config.toml](../.codex/config.toml). SmartSmash caps project subagents at three concurrent threads and inherits the active model and permissions. [Repository instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md) · [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)

If your client reports that project configuration is disabled, review the checked-in settings and mark SmartSmash as trusted in Codex to enable the custom roles and concurrency cap.

## Custom agents

Keep each project role's name, description and instructions identical across clients. [Project roles](../AGENTS.md#project-roles) · [Gemini roles](gemini-setup.md#custom-agents) · [Claude Code roles](claude-setup.md#custom-agents)

| Role | Work to assign |
| --- | --- |
| [`ui-builder`](../.codex/agents/ui-builder.toml) | Required for all UI work, including design, implementation, accessibility, and verification. |
| [`domain-builder`](../.codex/agents/domain-builder.toml) | App rules and the assigned persistence or integration boundary. |
| [`change-reviewer`](../.codex/agents/change-reviewer.toml) | Independent review of an assigned diff. The role stays read-only by instruction and inherits the parent session's permissions. |

For any change that touches the UI, assign the UI portion to `ui-builder` under the [repository instructions](../AGENTS.md#implementation-and-verification). When assigning work, provide the role, baseline, owned paths, acceptance criteria, and expected checks. If the client cannot launch `ui-builder`, the primary agent follows its instructions directly.

## Project skills

- [`$smartsmash-deliver-feature`](../.agents/skills/smartsmash-deliver-feature/SKILL.md) takes an agreed user journey through implementation and verification.
- [`$smartsmash-review-change`](../.agents/skills/smartsmash-review-change/SKILL.md) reviews a change against its intended baseline and acceptance criteria.

Codex discovers project skills in `.agents/skills/`. Use the client skill picker or invoke a skill by name. Claude Code reaches the same skills through the wrappers in `.claude/skills/`. [Skill discovery](https://learn.chatgpt.com/docs/build-skills)

## Verify changes to this setup

- Parse the TOML and skill frontmatter, confirm parity with [the Gemini plugin agents](../.agents/plugins/smartsmash/plugin.json) and [the Claude Code agents](../.claude/agents/) when changing shared role definitions, check repository links, and run `git diff --cached --check` after staging.
- In a fresh Codex session, check that the project guidance and both project skills are available. Verify role selection when you next use a named role for authorized work.

The [development plan](../PLANS.md), [goals](../GOALS.md), and [prompt examples](../PROMPTS.md) follow the lightweight workflow conventions in the [OpenAI Codex Cookbook](https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex).
