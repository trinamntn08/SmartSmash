---
name: "smartsmash-deliver-feature"
description: "Implement a SmartSmash feature or fix through its normal user journey and verify the requested behavior."
---

# Deliver a SmartSmash change

1. Read [AGENTS.md](../../../AGENTS.md), [goals](../../../GOALS.md), [current status](../../../docs/status.md) and the [shared workflow](../../../docs/agents/workflow.md). Identify the requested outcome, affected entry point, owned files and shared contracts.
2. Use the [shared TDD skill](../smartsmash-tdd/SKILL.md) for every new feature and bug fix. The primary agent assigns a builder and a separate reviewer for each change. Use [orchestration](../smartsmash-orchestrate/SKILL.md) for dependent assignments, shared acceptance tests or a session handoff.
3. Demonstrate the expected failure, implement the behavior, then refactor with passing tests. Exercise the relevant recording import, replay, SmartFlow or analysis journey. Check rejected inputs, existing workspaces, cancellation, retries, previews and worker failures where relevant. Keep test footage and generated output out of Git.
4. Run the applicable [checks](../../../AGENTS.md#commands). Use the [development guide](../../../DEVELOPMENT.md#development) for fixtures and platform setup. Record actual results and any checks you could not run in the plan or handoff.
5. Update affected commands and public interfaces in the documentation. Send the integrated diff and test evidence to a separate `change-reviewer` for [independent review](../smartsmash-review-change/SKILL.md). Resolve findings and obtain review of the final change before the primary agent follows the Git workflow in AGENTS.md. Report results and remaining limitations.
