# SmartSmash repository instructions

## Start here

- Check `git status --short --branch` and confirm the intended baseline. Preserve existing edits and worktree state. For a handoff involving a remote branch or pull request, verify the relevant upstream ref and commit before continuing.
- Read [current status](docs/status.md) and [project goals](GOALS.md) before changing app behavior. Apply any closer `AGENTS.md` in the directories you edit.
- Use [PLANS.md](PLANS.md) for work with dependent steps, shared contracts, or data migrations. Keep simple fixes proportional to their scope.

## Implementation and verification

- Define the observable user outcome. Use the app's normal entry point and preserve behavior outside the requested change.
- For every change that touches the UI, the primary agent must assign the UI work to the `ui-builder` subagent ([Codex](.codex/agents/ui-builder.toml) · [Gemini](.agents/plugins/smartsmash/agents/ui-builder.md)). This applies to design, layout, styling, user-facing copy, interactions, accessibility, and interface bug fixes, including the UI portion of larger changes. If the client cannot launch the role, the primary agent follows its instructions directly.
- Keep UI, app rules, and persistence separate where their responsibilities differ. Reuse existing contracts and conventions. Record decisions that constrain later work in `docs/decisions/`.
- Keep secrets, private data, and generated output out of Git. Document needed configuration using example values.
- Run the smallest meaningful checks for the affected behavior. Add the actual install, run, and test commands to the [README](README.md) when the app scaffold introduces them. Record verified milestone changes and handoff blockers in [current status](docs/status.md).

## Git and delegation

- Use focused topic branches. The owner has authorized committing and pushing to `origin`, the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). Verify the remote URL before pushing.
- After each completed change, run the applicable checks and review `git diff --cached` and `git diff --cached --check` before committing. Add a `Branch: <branch-name>` trailer to the commit message using the current branch name.
- Push each commit to its matching branch on `origin` before starting the next change. Use `git push --set-upstream origin HEAD` on the first push of a branch and `git push origin HEAD` on subsequent pushes. Verify the remote branch points to the pushed commit.
- Once the task is complete and the applicable checks pass, merge the topic branch directly into the latest `main` and push `main` to `origin`. The agent owns verification and proceeds without waiting for owner review or manual testing. Verify that `origin/main` points to the pushed commit and report the branch, commit SHA, and GitHub commit link. If a merge or push is blocked, report the branch, local commit SHA, and Git error.
- When delegation is authorized, use the project roles ([Codex setup](docs/codex-setup.md#custom-agents) · [Gemini setup](docs/gemini-setup.md#custom-agents)) for independent work. Assign specific paths, the baseline, acceptance criteria, and checks. The primary agent owns shared contracts, dependency manifests, integration, and final validation.
