# Automatic replay stats

## Outcome

Opening a recording shows elapsed video time, shots played and shuttle speed together over the replay. The clock follows the displayed frame during playback and seeking. The overlay identifies metrics that cannot yet be calculated from the recording.

## Scope and dependencies

- Use the normal recording picker and the automatic replay. Reuse the existing presentation timeline and the rally preview styling.
- Use the indexed video time from the start of the clip for the clock. A rally clock requires detected rally boundaries.
- Keep the stroke count unavailable until contact detection can pass a benchmark against independent labels. The existing image and audio experiments missed most provisional contacts.
- Keep physical shuttle speed unavailable until the app can establish capture timing and flight geometry from the recording and validate the measurement against paired footage.

## Verification

- Ran `npm run typecheck`, `npm run test:unit` (107 tests), `npm run fixture:browser`, `npm run model:player`, `npx playwright test` (15 Chrome tests) and `npx vite build`.
- The Chrome tests cover the normal recording picker at 320 px at 100% and 200% zoom, native playback, exact seeking, and the unavailable labels and explanation. The manual review and demo scenarios also passed.
- A production preview opened a local 30 fps match recording in Chrome at 1440 px and 390 px. The clock started at 00:00.0, showed 00:10.0 after seeking and advanced with playback. Both unavailable states appeared with the explanation.
- Reran the trajectory benchmark against the provisional burned-in counter at 3.000–10.967 seconds. It found 10 candidates and matched 6 of 13 reference transitions within 166.667 ms. All three local match files have 30 fps presentation timelines. The [smash measurement contract](../decisions/0001-first-smash-metric.md) uses verified capture time, and the current core requires at most 10 ms between usable observations.

## Handoff

The [automatic analysis plan](automatic-court-analysis.md#implementation-order) tracks the contact detection and speed dependencies.
