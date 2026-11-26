# SmartSmash

SmartSmash helps badminton players record practice with one phone and replay their fastest measured smash. The first milestone uses the standard Pixel 6 to validate frame timing and manual measurement in a local desktop reviewer.

## Start here

- [Project goals](GOALS.md) captures the app brief and initial success criteria.
- [Current status](docs/status.md) records the verified baseline and next milestone.
- [First measurement plan](docs/plans/first-measurement.md) covers the Pixel pilot, implementation order, and validation.
- [Development plan](PLANS.md) describes how to plan and verify later work.
- [Codex setup](docs/codex-setup.md) documents repository instructions, custom agents, and skills.
- [Prompt examples](PROMPTS.md) provides starting points for planning, implementation, and review.

## Development

Open the Git root in your editor or Codex. Check the working branch and local edits before starting. The first measurement work is on `feat/first-measurement`.

```powershell
git status --short --branch
git switch feat/first-measurement
git log -1 --oneline
```

Start the [Pixel 6 timing trial](docs/plans/first-measurement.md#1-qualify-the-pixel-6-camera-to-file-route) with FFmpeg and FFprobe. Keep original videos in a private folder outside the repository. The [measurement fixtures](docs/plans/first-measurement.md#3-implement-the-measurement-contract-and-fixtures) exercise the core while the Pixel clips are collected.

Use Node.js 24 LTS and npm. The measurement package uses TypeScript and Vitest, with versions pinned in [package.json](package.json).

```powershell
npm ci
npm run typecheck
npm run test:unit
```

The unit suite checks capture-time mapping, plane calibration, speed and sensitivity, eligibility, and ranking. The [first measurement plan](docs/plans/first-measurement.md#exact-calculation-and-adapter-fixtures) describes the expected results.

The Git remote `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). After checks pass, record the branch in the commit message and push each commit to the matching GitHub branch. See the [commit and push workflow](AGENTS.md#git-and-delegation) for the trailer format and handoff details.
