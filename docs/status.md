# SmartSmash status

## Current baseline

- The desktop browser estimates the active court and near-side player movement from local AVC files, direct MP4 links and attached recordings. Playback shows court lines, tracked positions and estimated movement with coverage. Development tools retain the original annotation workflows. [Development and review guide](../README.md#development)
- The refactor in `19f145a` separates capture timing, flight-plane calibration, speed, ranking, rally strokes, and court movement. The review workflow owns session state and calls the algorithms through typed interfaces. [Architecture](architecture.md) · [Algorithm contracts](algorithms.md)
- Type checking, 107 unit tests, 13 Chrome tests and the production build passed for near-side tracking. The owner’s full sample finished in about 92 seconds in desktop Chrome and reported two near-side tracks with 87% and 84% coverage. The smoke test observed no requests outside the app origin. Distance accuracy and coverage across additional camera placements remain open. [Automatic analysis verification](plans/automatic-court-analysis.md#verification-and-handoff)
- Presentation-time import supports fragmented H.264 MP4 files. The new Chrome regression opens a generated multi-fragment recording and decodes its last frame. The owner’s 16-minute match file opened in the production app, and Chrome decoded frames at the start, middle and end across all 29,687 indexed frames. Court detection reported insufficient evidence on that clip. Type checking, the production build, all 107 unit tests, the automatic-court and media Chrome specs, and the Collet reference check passed. [Fragmented MP4 regression](../tests/e2e/automatic-court.spec.ts)
- Automatic review plays the original recording at its native rate while batch analysis runs. Chrome replayed the owner’s fragmented file at the start and after a seek without showing a decoding cover. The separate court reference clip replayed during tracking and after it returned both near-side tracks. Exact frame inspection is available when paused. [Playback verification](plans/recording-playback.md#verification)
- Near-side tracking now uses a replaceable identity matcher and leaves movement gaps at ambiguous associations. Production Chrome verified the original crossing at 0:17 and distinct IDs after the end change at 1:11. The updated sample covered 71.4% of available near-side player time, compared with 73.4% on the baseline. Similar white kits still caused a later misassociation. Type checking, 114 unit tests, 15 Chrome tests, and the production build passed. [Replay timestamps and coverage](plans/near-side-player-identity.md#verification) · [Matcher contract](algorithms.md#automatic-player-tracking)
- The 16-minute mixed-doubles recording now detects the court. Production Chrome showed the outline on the original file before and after small framing shifts, including at the last frame. A 56-second excerpt across those views completed near-side tracking. [Court recovery verification](plans/automatic-court-analysis.md#court-recovery-after-small-changes-in-framing)
- The prior Android preview signature and assets verified. Native device testing and the Pixel 6 capture trial remain open. [Refactor verification](plans/algorithm-modules.md#verification)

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
- The SmartSmash header returns from a recording review to the homepage and clears the active session. Chrome verified clicking the logo on the web and using the keyboard in Android preview mode. `npm run typecheck`, `npx vite build`, and all 12 tests in `npx playwright test tests/e2e/reviewer.spec.ts` passed. [Navigation regression](../tests/e2e/reviewer.spec.ts)
- On 26 November 2026, the Windows development machine had Node.js 24.19.0 LTS, npm 11.17.0, FFmpeg and FFprobe 8.1.1, and Google Chrome 158.0.8127.37. Android platform tools are available for the conditional capture experiment.
- `origin` points to the [SmartSmash GitHub repository](https://github.com/trinamntn08/SmartSmash). The [commit and push workflow](../AGENTS.md#git-and-delegation) records the branch for each new commit.

## Initial Git history

| Branch | Commit | Change |
| --- | --- | --- |
| `main` | `b8fcd4d` | Bootstrapped the SmartSmash repository. |
| `feat/first-measurement` | `acf79c3` | Prepared the first measurement milestone. |

## Next milestone

Validate court selection and movement estimates for the half nearest the camera on raw centered and rear-corner views. Any analysis, including future speed, obtains its geometry and timing automatically from the recording. [Automatic analysis plan](plans/automatic-court-analysis.md) · [Product goals](../GOALS.md)

Profile near-side tracking before exposing incremental results in replay or live camera analysis. Measure analysis latency, playback drops, and tracking quality. [Recording playback and real-time analysis](plans/recording-playback.md)

The stroke benchmark can use provisional overlay transitions or independently labeled contacts on the video timeline. The initial trajectory and audio baselines missed most provisional contacts. [Benchmark command](../README.md#stroke-detector-benchmark) · [Verification](plans/automatic-court-analysis.md#verification-and-handoff)

Speed validation remains open for automatically verifiable camera timing and paired same-shot reference footage. The manual measurement milestone documents the calculation fixtures and the historical Pixel 6 plan. [First measurement prototype](plans/first-measurement.md) · [Measurement contract](decisions/0001-first-smash-metric.md)
