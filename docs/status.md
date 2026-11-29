# SmartSmash status

## Current baseline

- The browser reviewer supports the bundled demo, manual smash measurement and replay, court-calibrated rally review, direct HTTPS MP4 import, and YouTube references with local MP4 attachments. [Development and review guide](../README.md#development)
- The refactor in `19f145a` separates capture timing, flight-plane calibration, speed, ranking, rally strokes, and court movement. The review workflow owns session state and calls the algorithms through typed interfaces. [Architecture](architecture.md) · [Algorithm contracts](algorithms.md)
- Type checking, 96 unit tests, 12 Chrome tests, the production build, and the Collet reference check passed. The Android APK signature and assets verified. Native device testing and the Pixel 6 capture trial remain open. [Refactor verification](plans/algorithm-modules.md#verification)

## Milestone history

- The repository has Git, editor conventions, project-scoped Codex configuration, and planning and review workflows.
- The local Codex CLI discovered `AGENTS.md` and both skills. This milestone used the named `domain-builder`, `ui-builder`, and `change-reviewer` roles in the app client.
- The first measurement work began on `feat/first-measurement`, based on `main` at `b8fcd4d`. The TypeScript core and Chrome desktop reviewer are ready for synthetic rehearsal. The import checkpoint requires generated AVC and a matching source-linked manifest. [Synthetic rehearsal](../README.md#development) · [Source-linked media decision](decisions/0002-source-linked-media-evidence.md)
- On Windows, `npm ci`, `npm run typecheck`, `npm run test:unit` (61 tests), `npm run test:e2e` (5 Chrome tests), and `npm run build` passed. FFprobe verified 100 fixture samples at the expected 8 ms intervals, and frame hashes confirmed distinct decoded images. The reviewer selected the 252 km/h synthetic shot with the matching replay and 2 of 3 reviewed shots measurable.
- The owner preview includes a one-tap demo in Chrome and a debug-signed APK under `.tmp/deliverables/`. Type-check, all 61 unit tests, all seven Chrome tests, the production build, and `npm run apk` passed. The APK signature verified, and a mobile Chrome session using the assets extracted from the APK measured 252 km/h and exercised the export with a test host. No Android device was attached, and the emulator image transfer timed out. The [Android preview decision](decisions/0003-package-the-android-preview.md) records the asset route and remaining device checks.
- The Collet public-reference run verified two real videos and three published data tables. The core reproduced the 234.499 km/h centre-of-mass calculation and Chrome rejected both unverified timelines. Paired same-shot speed and winner comparisons remain at zero. [Reference validation](plans/first-measurement.md#5-validate-reference-accuracy-and-the-owner-workflow)
- `feat/measurement-ui` adds a court-first sample preview and a matching measurement display in the reviewer. Type checking, 61 unit tests, seven Chrome tests, and the production build passed. The [rally analysis interface plan](plans/rally-analysis-ui.md) lists the mockup features and the data needed to drive them from recordings.
- `feat/rally-analysis` adds manual rally boundaries and contacts, links eligible smash speeds, and estimates player distances from marked court-floor positions. The [rally review guide](plans/rally-analysis-ui.md#review-sequence) includes a distance rehearsal and the remaining footage and automation work.
- `feat/video-link-import` adds YouTube reference bookmarks and browser rally review from direct HTTPS AVC links. The [video link import plan](plans/video-link-import.md) records the supported sources and the remaining embedded-player work.
- `fix/youtube-link-feedback` shows **Open on YouTube** as soon as a supported link is pasted and offers **Add YouTube reference** for bookmarks. Type checking, the production build, and three focused Chrome tests passed. The in-app browser opened the supplied match and played it on YouTube.
- `feat/youtube-rally-workflow` adds manual rally bounds and stroke counts to YouTube references. A local MP4 can open frame review and retain the source link. The production preview accepted the supplied YouTube match link, calculated duration and count from test marks, and decoded a separate local badminton clip.
- On 26 November 2026, the Windows development machine had Node.js 24.19.0 LTS, npm 11.17.0, FFmpeg and FFprobe 8.1.1, and Google Chrome 158.0.8127.37. Android platform tools are available for the conditional capture experiment.
- `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). The [commit and push workflow](../AGENTS.md#git-and-delegation) records the branch for each new commit.

## Initial Git history

| Branch | Commit | Change |
| --- | --- | --- |
| `main` | `b8fcd4d` | Bootstrapped the SmartSmash repository. |
| `feat/first-measurement` | `acf79c3` | Prepared the first measurement milestone. |

## Next milestone

The proposed [automatic court and rally analysis plan](plans/automatic-court-analysis.md) records the rear-view sample findings and outlines a single-recording workflow. The first proposed deliverable is validated active-court detection on raw footage.

Validate the manual fastest-smash workflow on the Pixel 6 and on eligible same-shot reference footage. [First milestone plan](plans/first-measurement.md) · [Product goals](../GOALS.md) · [Measurement contract](decisions/0001-first-smash-metric.md)

- Start the device work by filming a short 1/8× stock-camera timing trial on the standard Pixel 6, copying the untouched file over USB, and comparing the capture clock against the stored samples. Then test the measured target and straight-smash recordings. File timing, framing, cork visibility, and decoding determine the capture and import route.
- Qualify the original-file route, then run the owner session. Independent reviewer agreement and paired-reference speed and winner-selection checks still need eligible recordings.

Planning verified the published Pixel 6 specifications, ran the documented file inspection commands on a synthetic clip, probed the two public Collet smash MP4s at 30 fps presentation, and reproduced the approximately 234 km/h Figure 3 centre-of-mass benchmark under its inferred time convention. The original Pixel clips and suitable same-shot reference footage are still needed to verify the camera route and speed accuracy.
