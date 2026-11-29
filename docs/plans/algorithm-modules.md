# SmartSmash algorithm module refactor

## Outcome

Contributors can test and extend the measurement and rally algorithms through typed interfaces. Reviewers can use the existing browser and Android preview workflows with the same calculations, quality outcomes, and controls.

## Scope and acceptance criteria

- Frame timing and eligibility, flight-plane geometry, smash speed, ranking, rally strokes and duration, and court-floor movement each have a focused algorithm module and direct unit coverage.
- Algorithm modules take data as input. Review state and browser lifecycles live in the review workflow, and recording and frame I/O live in media adapters.
- Architecture and module documentation trace the dependencies, units, failure outcomes, test fixtures, and two extension examples.

## Steps and dependencies

1. Verify `origin/main` and run the baseline checks before code changes.
2. Separate shared projective geometry, capture eligibility, speed estimation, and rally algorithms. Keep `evaluateShot` and `analyzeRally` as the review workflow entry points.
3. Move recording adapter dispatch into media. The UI builder separates review state and effects from the top-level view and connects the YouTube panel to the reference metric.
4. Check algorithm outputs against the fixtures, run both review routes through Chrome, verify the Android package, and update the architecture, decision record, README, and status.

## Verification

Baseline `d9534a7` passed `npm run typecheck`, `npm run test:unit` (91), `npm run test:e2e` (12), and `npm run build`. The final Chrome run covered the bundled demo, smash measurement and replay, rally metrics, linked MP4, and YouTube reference with a local MP4 attachment.

The refactored build passed type checking, 96 unit tests, 12 Chrome tests, and the production build. The cached Collet reference test passed, including the 234.499 km/h trajectory diagnostic and timing rejection for both source clips. The Android debug APK built with JDK 21, verified with `apksigner`, and contained all 108 production assets with matching hashes. Chrome exercised the bundled-image route and export. The native device run remains open because no Android device or emulator was attached.

## Handoff

The refactor was implemented in `19f145a` on `refactor/algorithm-modules` from `main` at `d9534a7`. The architecture guide covers dependency direction and extension points. The algorithm guide records the interfaces, units, outcomes, and fixtures. [Architecture overview](../architecture.md) · [Algorithm contracts](../algorithms.md)

Record native Android preview results and Pixel 6 capture evidence in the milestone status when device testing is complete. [Current status](../status.md#next-milestone)
