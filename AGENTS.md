# SmartSmash repository instructions

## Start here

- Check `git status --short --branch` and confirm the intended baseline. Preserve existing edits and worktree state. For a handoff involving a remote branch or pull request, verify the relevant upstream ref and commit before continuing.
- Read [current status](docs/status.md) and [project goals](GOALS.md) before changing app behavior. Apply any closer `AGENTS.md` in the directories you edit.
- Use [PLANS.md](PLANS.md) for work with dependent steps, shared contracts, or data migrations. Keep simple fixes proportional to their scope.

## Implementation and verification

- Define the observable user outcome. Use the app's normal entry point and preserve behavior outside the requested change.
- Keep UI, app rules, and persistence separate where their responsibilities differ. Reuse existing contracts and conventions. Record decisions that constrain later work in `docs/decisions/`.
- Keep secrets, private data, and generated output out of Git. Document needed configuration using example values.
- Run the smallest meaningful checks for the affected behavior. Add the actual install, run, and test commands to the [README](README.md) when the app scaffold introduces them. Record verified milestone changes and handoff blockers in [current status](docs/status.md).

## Git and delegation

- Use focused topic branches. After each completed coding change, run the applicable checks, review `git diff --cached` and `git diff --cached --check`, and create a local commit. The owner has authorized these commits without separate confirmation. Confirm the intended remote and publishing scope before pushing.
- When delegation is authorized, use [the project roles](docs/codex-setup.md#custom-agents) for independent work. Assign specific paths, the baseline, acceptance criteria, and checks. The primary agent owns shared contracts, dependency manifests, integration, and final validation.
