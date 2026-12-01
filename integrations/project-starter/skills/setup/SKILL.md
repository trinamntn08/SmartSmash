---
name: setup
description: Set up this repository, verify a change, prepare a handoff, or choose optional tools through one project workflow.
disable-model-invocation: true
---

# Project starter

Start at the SmartSmash repository root. Read `AGENTS.md`, `GOALS.md`, and `docs/status.md`. Run `git status --short --branch` and preserve existing edits. Use the mode named by the user. With no mode, use `onboard`.

- **onboard** — Use the repository map in `AGENTS.md` and the development commands in `README.md` to identify the relevant code and tests. Write a short task brief with one observable outcome and one verification scenario. When the user requests an implementation, follow the shared workflow at `.agents/skills/smartsmash-deliver-feature/SKILL.md`.
- **verify** — Review the diff and run `git diff --check` plus `git diff --cached --check`. Run the project's documented checks relevant to the change and compare the result to the acceptance criteria. Report the commands and results, and any blocker or remaining verification gap.
- **handoff** — Read the diff and available check results. Produce a compact Markdown handoff with the change, its user impact, evidence, and unresolved decisions. If a file is requested, create it locally and keep sensitive data out of the handoff.
- **integrations** — Read [capability recipes](references/capabilities.md). Choose the relevant capability already in the repository. State what it needs and how to use it. For a recurring local job, run and verify the command once before registering it with the user's scheduler.
