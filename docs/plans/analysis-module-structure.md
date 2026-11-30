# Organize recording analysis by responsibility

## Outcome

Developers can find court detection, player tracking, and rally metrics under `src/analysis/`. Opening a recording still runs court detection and then near-side player tracking. The development reviewer still supports manual rally and linked-video annotations.

## Steps and dependencies

1. Group court detection, image evidence, and floor calibration under `court/`. Group single-frame player detection, track assembly, and movement metrics under `players/`. Move rally composition, stroke metrics, and manual reference times to `rally/`.
2. Update both browser worker entry points and review imports. The UI continues to call `detectCourt` and `trackPlayers` for automatic recording analysis and `analyzeRally` for marked rallies.
3. Update the algorithm contracts and architecture links. [Module boundary decision](../decisions/0009-organize-recording-analysis.md)

## Verification

- `npm run typecheck` and `npm run build` passed. The production build includes the renamed court detection and player tracking workers.
- `npm run test:unit -- --exclude "**/.tmp/**"` passed all 108 project tests. The exclusion skips tests in local scratch checkouts.
- All 15 Playwright tests passed in Chrome, including automatic recording import, manual rally review, and linked-video references. Port 4173 was occupied, so the suite used a temporary Playwright configuration and matching test origin on a warmed Vite server.
- Chrome opened an 11-second local match clip through the recording picker in the production preview. It showed the court overlay, loaded both workers, and reported two near-side tracks with 82% and 86% video-time coverage at the final frame.

## Handoff

Branch `refactor/analysis-module-structure`, based on `5313ae1`.
