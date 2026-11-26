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

Use Node.js 24 LTS, npm, and installed Google Chrome. The fixture generator needs FFmpeg with `libx264` and FFprobe on the path. Dependency versions are pinned in [package.json](package.json).

```powershell
npm ci
npm run fixture:browser
npm run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite. Select `.tmp/browser-fixtures/synthetic-smashes.mp4` as the recording and `.tmp/browser-fixtures/synthetic-smashes.timing.json` as the timing manifest. The reviewer identifies this as a synthetic practice fixture. The Pixel 6 import route is pending the phone timing trial.

For a fixture rehearsal, use frame 1 to mark the target's four corners and the two ends of the blue check length. Enter 5.28 m for width, 2.48 m for height, and 2.00 m for the check length. Mark both orange landmarks on the target at frame 1 and again at frame 100. At frame 17, add the first shot and recheck the orange landmarks near it. Use frames 17 and 18 as the pre-contact and departure bounds, then mark the white cork centre on frames 18–24. Evaluate the shot and finish the review to see about 252 km/h. The [fixture coordinates](tests/fixtures/browser-v1.json) also describe the other shots.

Run the checks from the repository root.

```powershell
npm run typecheck
npm run test:unit
npm run test:e2e
npm run build
```

The browser suite generates its own recording and starts its own local server. Generated media in `.tmp/browser-fixtures/` stays out of Git. The [first measurement plan](docs/plans/first-measurement.md#exact-calculation-and-adapter-fixtures) describes the expected results.

The Git remote `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). After checks pass, record the branch in the commit message and push each commit to the matching GitHub branch. See the [commit and push workflow](AGENTS.md#git-and-delegation) for the trailer format and handoff details.
