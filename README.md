# SmartSmash

SmartSmash is a new app project. The repository contains the development setup and planning docs. The app brief will establish the first user journey and target platform.

## Start here

- [Project goals](GOALS.md) captures the app brief and initial success criteria.
- [Current status](docs/status.md) records the verified baseline and next milestone.
- [Development plan](PLANS.md) describes how to plan and verify the first release slice.
- [Codex setup](docs/codex-setup.md) documents repository instructions, custom agents, and skills.
- [Prompt examples](PROMPTS.md) provides starting points for planning, implementation, and review.

## Development

Open the Git root in your editor or Codex. Check the working branch and local edits before starting. For development work, create a focused topic branch from the intended baseline.

```powershell
git status --short --branch
git switch -c feat/first-app-slice
```

See the latest checkpoint with `git log -1 --oneline`. Before committing, run `git diff --cached --check` and review the staged diff. The first app slice should add the runtime prerequisites and working install, run, and test commands here.
