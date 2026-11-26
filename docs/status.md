# SmartSmash status

## Repository baseline

- The repository has Git, editor conventions, project-scoped Codex configuration, and planning and review workflows.
- The local Codex CLI discovered `AGENTS.md` and both skills. This milestone used the named `domain-builder` and `change-reviewer` roles in the app client.
- The first measurement work is on `feat/first-measurement`, based on `main` at `b8fcd4d`. The pure TypeScript core and Vitest harness cover sample timing, plane calibration, shot measurement, sensitivity, and ranking. `npm ci`, `npm run typecheck`, and `npm run test:unit` passed on Windows with 47 tests.
- On 26 November 2026, the Windows development machine had Node.js 24.19.0 LTS, npm 11.17.0, FFmpeg and FFprobe 8.1.1, and Google Chrome 158.0.8127.37. Android platform tools are available for the conditional capture experiment.
- `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). The [commit and push workflow](../AGENTS.md#git-and-delegation) records the branch for each new commit.

## Initial Git history

| Branch | Commit | Change |
| --- | --- | --- |
| `main` | `b8fcd4d` | Bootstrapped the SmartSmash repository. |
| `feat/first-measurement` | `acf79c3` | Prepared the first measurement milestone. |

## Next milestone

Build the manual fastest-smash journey in the [first milestone implementation plan](plans/first-measurement.md). The [product brief](../GOALS.md) and [measurement contract](decisions/0001-first-smash-metric.md) define the result.

- Start the device work by filming a short 1/8× stock-camera timing trial on the standard Pixel 6, copying the untouched file over USB, and comparing the capture clock against the stored samples. Then test the measured target and straight-smash recordings. File timing, framing, cork visibility, and decoding determine the capture and import route.
- Exercise the manual desktop reviewer with a generated recording while footage is collected.

Planning verified the published Pixel 6 specifications, ran the documented file inspection commands on a synthetic clip, probed the two public Collet smash MP4s at 30 fps presentation, and reproduced the approximately 234 km/h Figure 3 centre-of-mass benchmark under its inferred time convention. The original Pixel clips and suitable same-shot reference footage are still needed to verify the camera route and speed accuracy.
