# Near-side player identity

## Outcome

Opening a recording keeps each near-side marker and movement estimate tied to the same player through crossings, occlusions, and edits where the video supports the identity.

## Scope and acceptance criteria

- Preserve the existing import, worker result, and movement views. Track the half closest to the camera throughout the recording.
- Match detections through a replaceable, deterministic identity matcher. Keep matching weights and limits in named defaults and keep image extraction out of the matcher.
- Leave a measured gap where identity is ambiguous. Assign distinct clip-local IDs when different players move onto the near court.
- Reproduce the sample failures around 0:17 and 1:11, then check the updated full recording for marker association and coverage.

## Steps and dependencies

1. Review the saved candidate and isolate its pixel features, identity matching, and track assembly.
2. Exercise the matcher on synthetic and locally recorded detections. Verify the rules for accepting an identity after a cut and excluding uncertain movement.
3. Run the production recording import in Chrome, inspect the replay against the saved baseline, and document the limits.
4. Run type checking, unit tests, browser tests, and the production build. Commit and push the verified topic branch.

## Verification

### Chrome replay

Opened the owner's 3:01.467 indexed sample through **Open recording** in production Chrome on the baseline at `21c574d` and on the updated branch. Both runs found the court, played and paused the source while analysis ran, and finished player tracking. The updated run reached the last indexed frame with zero page errors and zero cross-origin requests.

| Time | Visual comparison |
| --- | --- |
| 0:15.50–0:19.00 | Baseline Player 1 moved to the teammate in black leggings by 0:17.03. The updated markers stayed with the shorts-wearing Player 1 and leggings-wearing Player 2 at 0:17.03 and the sampled frames through the crossing. |
| 1:09.50–1:16.03 | The baseline carried Player 2 across the cut at 1:10.80. The updated replay had no marker at the cut, showed the first incoming teammate as Player 3 at 1:10.87, and showed both Players 3 and 4 at 1:15.53. The first team's IDs stopped before the cut. |
| 0:02–2:58, then 2:59.50, 3:00.50, and 3:01.47 | Inspected the updated replay every two seconds through 2:58 and checked the closing frames. Also checked frames near the edits at 0:34.73, 0:43.90, 0:58.33, 1:25.70, 1:44.37, 2:00.90, 2:15.50, 2:23.20, 2:34.47, and 2:49.77. Both lineups retained measurable tracks. The visible markers had gaps during overlap and around edits, including 1:25.70, 2:00.90, and 2:34.47. The white-shirted teammates still showed a misassociation around 1:57.50–2:00.00. |

### Automated checks

- `npm run typecheck`, `npm run test:unit` (114 tests), `npm run test:e2e` (15 Chrome tests), and `npm run build` passed. Unit cases cover overlapping teammates, ambiguity without appearance learning or movement across the gap, an isolated detection competing with a stale track, and team changes after edits or absences.
- The worker's saved detections produced the same track result in a deterministic replay without video decoding or person inference.
- Summing measured movement intervals gives 266.53 player-seconds on the baseline and 259.20 on the update, or 73.4% and 71.4% of two tracked players throughout the clip. The baseline includes time assigned to the wrong player. For the updated tracks, the original team's coverage was 75.8% and 79.5% of its near-side interval. The incoming team's coverage was 65.4% and 69.5% of its near-side interval. Player 4's first accepted observation was at 1:15.37.

Visual review covers sampled frames. Similar shirts, unstable boxes during overlap, and obscured or fast-moving players can still cause missed or incorrect associations. The original camera geometry is assumed throughout a recording. Coverage and distance accuracy on other recordings remain unverified.

## Handoff

Worktree `.tmp/near-side-identity` on `fix/near-side-player-identity`, based on `21c574d`. Tune or replace the matcher through the documented interface. [Algorithm contract](../algorithms.md#automatic-player-tracking)
