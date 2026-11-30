# Progressive near-side player tracking

## Outcome

Open a supported recording and see near-side player markers and estimated distances while the background tracking pass is still running. Playing, pausing and seeking keep the markers and movement estimates aligned with the presented image.

## Scope and acceptance criteria

- Publish player positions from the analyzed prefix when the existing tracking evidence checks pass. Keep player names and colors consistent as more evidence arrives.
- Show a pending distance panel and hide player markers and the map when the displayed frame is ahead of the latest supported snapshot. Return to the tracked positions and distances when seeking back. Tracking gaps still limit the movement estimate.
- Keep tracking in the existing local worker. Show estimated distances, coverage and the court map for the displayed frame as soon as there is a supported track snapshot. Use the final tracks after processing completes.

## Steps and dependencies

1. Assign each sampled detection to an existing track or a new track once. Reuse the same observations, smoothing and eligibility checks for intermediate and final results.
2. Throttle intermediate worker snapshots independently of percentage updates. Keep the last supported snapshot across progress-only messages. After a camera cut or an absence, wait for the lineup matcher’s evidence window before publishing positions that depend on it.
3. Use the worker's presentation-time bounds in the automatic replay and replace the snapshot with the final result when the pass completes.

## Verification

- Passed `npm run typecheck`, `npm run test:unit` (108 tests), `npx playwright test tests/e2e/automatic-court.spec.ts --workers=1` (4 Chrome tests), `npx playwright test` (16 Chrome tests), and `npm run build`.
- The Chrome regression opens a fragmented MP4 through the normal picker and checks that the first markers appear while tracking is still active. It verifies that a progress-only message retains the supported preview, a seek past its end hides the markers, a seek back restores them, and the final tracks preserve marker colors when a second track appears.
- On the 109.67-second reference recording in desktop Chrome, court detection took 3.0 seconds from opening. A first marker appeared at 4.9 seconds with progress at 1%. The pass finished at 67.2 seconds with two tracks and 87% and 84% coverage. The real recording also exercised a seek past the analyzed prefix, a seek back, and native playback during tracking.
- On the same local clip, the prior build first displayed markers after finishing at 63.6 seconds from opening. Both runs returned 137.7 m and 132.8 m for the two tracks, with the same coverage. These desktop spot checks measure the improvement in first-marker latency. The full pass still runs in the background.
- The integration with `main` passed `npm run typecheck`, `npm run test:unit` (117 tests), `npx playwright test --workers=1` (20 tests), `npx vitest run tests/reference`, and `npm run build`. A cut regression verifies that interim tracks wait for lineup evidence and preserve the final IDs. The production preview opened the reference recording via **Load local file**, showed its first marker at about six seconds while tracking was active, and kept replay stats synchronized during seeking and playback. Tracking completed and displayed the final distances.
- The distance regression failed on the previous build while markers were already visible. The updated test verifies 1.0 m and coverage before completion, a pending message when seeking ahead, restored values when seeking back, and the final 4.0 m. A production preview with the reference recording showed 4.2 m at 3% tracking and restored the estimate after seeking back. Type checking, 117 unit tests, all 20 Chrome tests and the production build passed.

## Handoff

The scan still runs from the start of the recording and reaches later seeks in order. Device-specific total processing time and live camera inference are separate milestones. [Recording playback plan](recording-playback.md)
