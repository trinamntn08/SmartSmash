# Rally analysis interface

SmartSmash opens with a court view based on a local design reference in `docs/UI_mockup/`, which Git ignores. Expand **Synthetic measurement tools**, open a synthetic fixture with its timing manifest, then choose **Rally analysis**. [Fixture rehearsal](../../DEVELOPMENT.md#development) The original Pixel 6 footage route still requires device qualification.

## Feature list

| Feature shown in the mockup | Manual rally review | Follow-up |
| --- | --- | --- |
| Elapsed rally time | Set start and end frames. The clock follows verified capture time during playback and frame seeking. | Suggest rally boundaries for review. |
| Total strokes | Mark each contact frame. The counter updates as the playhead passes each distinct mark. | Suggest racket contacts across stroke types. |
| Shuttle speed in km/h | A marked contact can show its reviewed 15–45 ms average smash speed when the frame matches. | Validate any extension to other shot types or out-of-plane flight. |
| Player name tags | Name four players and mark their ground positions. Replacing or clearing a mark corrects the track for that player. | Suggest identities and positions for review. |
| Colored rings under players | Each ring follows the player's marked or interpolated position. An occlusion or gap hides the current position. | Validate suggested ground positions around jumps and occlusions. |
| Distance traveled in meters | Mark the four outer court corners to use the known court size. Distance adds the lengths of the supported path segments. Coverage indicates the share of elapsed time included. | Compare distance and coverage against independently marked real paths. |
| Top-down court map | Player positions and recent trails update during frame seeking and playback. The map shares the same floor coordinates as distance. | Evaluate readability and position accuracy across camera angles. |

## Review sequence

1. Scrub to the rally start and end and mark the contacts. Move to a clear frame to mark the outer doubles court corners in the order shown.
2. Mark each player's floor position at intervals of 500 ms or less and at changes of direction. Mark occlusions where the feet are obscured. See the [court-floor calibration decision](../decisions/0004-estimate-distance-on-the-court-floor.md).
3. Play or seek through the rally to inspect estimates and correct any marks. To show a speed, review that smash using the existing [speed workflow](../decisions/0001-first-smash-metric.md) and mark the same first contact or departure frame in the rally.

The current editor keeps one rally in the open recording session.

For a distance check on the synthetic fixture, set the rally to frames 1–41 and mark the [fixture rectangle corners](../../tests/fixtures/browser-v1.json) as the court. Mark Player 1 at source coordinates (180, 220) on frame 1 and (391.2, 220) on frame 41. The final distance reads 2.4 m with 100% tracking coverage.

## Verification

### Rally review

- The perspective fixture recovered a known 5 m path and its intermediate position. Unit checks also covered timing breaks, unique stroke counts, invalid corner order, corrected marks, and distance coverage across occlusions and long gaps.
- The Chrome rally journey linked the existing 252 km/h measurement to its stroke, displayed a separate unmeasured stroke, and updated distance through seeks and playback. It also exercised removal of an occlusion, switching back to smash review, and session reset.
- Type checking, 66 unit tests, eight Chrome tests, the production build, and the signed Android preview build passed. The movement estimates still need validation with real court footage. Android device testing is pending.

### Preview baseline

- Chrome checks covered the preview and active reviewer at viewport widths of 320, 390, 768, 1024, and 1440 px. The distance and court map panels sit below the image on phones so the players stay visible.
- `npm run test:e2e` passed all seven Chrome tests. Coverage included opening the demo by keyboard, dropping the sample overlays when the recording opens, rejecting invalid timing, placing marks at 150% zoom, and displaying the measured 252 km/h result with replay and export.
- `npm run typecheck`, `npm run test:unit` (61 tests), and `npm run build` passed.
- `npm run apk` built the Android preview with JDK 21. Chrome exercised the bundled-frame route. Device installation and interaction still need a phone test.

## Preview image

The [court photo](../../src/assets/court-preview.webp) was created using the built-in image generation tool. The original reference is a local design input. The sample names and metrics are illustrative.

<details>
<summary>Image generation prompt</summary>

> Create an original photorealistic 16:9 video still for the SmartSmash badminton analytics preview. A fixed wide camera from just behind the near baseline, slightly off to the left, looking diagonally across an indoor green doubles court toward saturated blue metal walls. The full white-lined court, thin net, corrugated roof, and overhead sports lights set the scene. Four adult recreational doubles players are mid-rally with rackets, all full body and clearly visible: two staggered on the near half, two separated on the far half. The closest player's head and feet are near normalized image positions (0.37,0.44) and (0.37,0.79). The second near player's head and feet are near (0.46,0.53) and (0.46,0.66). The far players' heads and feet are near (0.64,0.51)/(0.64,0.63) and (0.75,0.49)/(0.75,0.63). Keep the bottom outer corners of the frame clear of people for analytics panels. Natural realistic sports footage, slightly elevated eye-level, commercially usable, a distinct original sports hall and people. Do not draw any overlay, text, labels, logos, branding, border, or watermark. Preserve empty breathing room in the top center above the people for a scoreboard.

</details>
