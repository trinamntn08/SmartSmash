# Rally analysis interface

SmartSmash opens with a court view based on the reference in `docs/UI_mockup/`. The preview shows where rally metrics, player markers, distance bars, and the court map would sit on a recording. Use the built-in synthetic demo or a compatible local recording with its matching timing manifest to try calibration, shot review, and replay. The original Pixel 6 footage route still requires device qualification.

## Feature list

| Feature shown in the mockup | SmartSmash today | Work to implement |
| --- | --- | --- |
| Elapsed rally time | The sample shows a rally clock. The reviewer displays verified capture timestamps. | Define rally start and end, allow corrections, and synchronize the elapsed clock with playback and frame seeking. Use verified capture time for measurement. |
| Total strokes | The sample shows a rally stroke count. The reviewer counts manually reviewed smash candidates. | Detect racket contacts across stroke types, let the reviewer add or remove contacts, and count each confirmed contact once within the rally. |
| Shuttle speed in km/h | The sample shows a speed value. A real review can display the fastest eligible measured smash. | Associate each eligible speed with its contact and replay segment. Keep the current 15–45 ms average and treat wider shot types or out-of-plane flight as separate validation work. Show when a speed is unavailable. |
| Player name tags | Four named players appear in the sample. | Track players through the recording and let the reviewer assign names, correct swaps, and hide uncertain labels. |
| Colored rings under players | The sample shows a matching color at each player's feet. | Anchor rings to the estimated ground position and synchronize them with playback. Use the same player color in the name tag, movement bars, and court map. |
| Distance traveled in meters | The sample shows one distance bar per player. | Calibrate the court floor, project player positions into meters, and sum the verified part of each path. Make gaps visible and use the bars to compare distance traveled. |
| Top-down court map | The sample shows player positions and short movement trails. | Reuse the calibrated floor positions. Update current positions and recent trails as the reviewer plays or seeks, with an indication when a track is missing. |

## Implementation order

1. Establish rally boundaries and time-synced manual contact events. This supplies the rally clock and a correctable stroke count.
2. Link the existing quality-checked smash measurements to those events. Validate any extension of the [speed metric](../decisions/0001-first-smash-metric.md) using suitable recordings.
3. Add player tracking and identity corrections. Introduce a ground-plane calibration for the court overlays and validate the distance estimates on known paths. The current smash calibration describes the vertical flight plane.
4. Drive player tags, rings, bars, and the court map from the same track data. Check synchronization when playing, seeking, or stepping frame by frame.

## Verification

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
