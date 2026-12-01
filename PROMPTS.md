# SmartSmash prompt examples

The examples use Codex skill syntax (`$smartsmash-...`). In Claude Code, use `/smartsmash-deliver-feature` and `/smartsmash-review-change` instead.

## Define the first app slice

> Read AGENTS.md, GOALS.md, PLANS.md, and docs/status.md. Use this app brief to define the first end-to-end user journey, the platform and stack constraints, and measurable acceptance criteria. Record the agreed product goals and draft an implementation plan. App brief = [describe the app and its users].

## Implement a planned slice

> Use `$smartsmash-deliver-feature` to implement [the agreed plan or outcome]. Verify the journey through its normal entry point, document any new development commands, and update the plan with the checks you ran.

## Review a change

> Use `$smartsmash-review-change` to review [the diff or branch] against [the intended base]. Report actionable findings with file locations, triggers, user impact, and any verification gaps. Keep the working tree read-only.
