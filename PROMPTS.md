# SmartSmash prompt examples

The examples use Codex skill syntax (`$smartsmash-...`). In Claude Code, replace `$` with `/`. See the [shared workflow](docs/agents/workflow.md) for assignments and checks.

## Define the first app slice

> Read AGENTS.md, GOALS.md, PLANS.md, and docs/status.md. Use this app brief to define the first end-to-end user journey, the platform and stack constraints, and measurable acceptance criteria. Record the agreed product goals and draft an implementation plan. App brief = [describe the app and its users].

## Implement a planned slice

> Use `$smartsmash-implement` to implement [the agreed plan or outcome]. Show the failing test before the fix, rerun it and verify the journey through its normal entry point. Give a separate reviewer the final diff and the failing and passing test results.

## Coordinate a change across the engine and editor

> Use `$smartsmash-orchestrate` to resume [plan]. Check the baseline and agree on the workflow contract before assigning the engine and editor files. Use `$smartsmash-test` to assign a read-only `tester` when behavior remains uncertain. Run the trials on the integrated build and give the tester the results. Record evidence and independent review in the task record.

## Review a change

> Use `$smartsmash-review` to review [the diff or branch] against [the intended base]. Report actionable findings with file locations, triggers, user impact, and any verification gaps. Keep the working tree read-only.
