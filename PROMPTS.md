# SmartSmash prompt examples

The examples use Codex skill syntax (`$smartsmash-...`). In Claude Code, replace `$` with `/`. See the [shared workflow](docs/agents/workflow.md) for assignments and checks.

## Define the first app slice

> Read AGENTS.md, GOALS.md, PLANS.md, and docs/status.md. Use this app brief to define the first end-to-end user journey, the platform and stack constraints, and measurable acceptance criteria. Record the agreed product goals and draft an implementation plan. App brief = [describe the app and its users].

## Implement a planned slice

> Use `$smartsmash-deliver-feature` to implement [the agreed plan or outcome]. Follow `$smartsmash-tdd` and verify the journey through its normal entry point. Give a separate reviewer the final diff and the failing and passing test results.

## Coordinate a change across the engine and editor

> Use `$smartsmash-orchestrate` to resume [plan]. Check the baseline and agree on the workflow contract before assigning the engine and editor files. Have both testers exercise the same workflow on the integrated build. Record the results and independent review in the plan.

## Review a change

> Use `$smartsmash-review-change` to review [the diff or branch] against [the intended base]. Report actionable findings with file locations, triggers, user impact, and any verification gaps. Keep the working tree read-only.
