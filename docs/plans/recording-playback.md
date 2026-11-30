# Recording playback and real-time analysis

## Outcome

Play a local recording at its original rate while SmartSmash automatically analyzes the near half of the court. Draw the available results at the time of the presented frame. Pausing, stepping and seeking keep precise frame selection.

## Scope and acceptance criteria

- A fixed rear-view recording opens through the normal file picker. Playback stays available during analysis and when court detection cannot produce a result.
- Continuous playback presents the original file through the browser. The viewer requests individual frames for paused inspection. It keeps the previous picture visible while waiting for a new frame.
- Automatic replay puts **Play** and **Pause** beside the scrubber. Clicking or dragging the scrubber seeks and plays from the selected point. Entering a frame number pauses for precise inspection. During a seek the visible picture, time, court map and player results stay synchronized until a decoded frame replaces them.
- Keep distances and the court map in the analysis column alongside the replay on wide screens. At narrow widths, place the results after the replay controls and before the analysis status. Keep the frame and results in document flow so scrolling cannot cover the analysis.
- A fragmented AVC recording with B-frames exercises playback from a seek, motion at the original rate, pause, stepping and playback to the end. Test the owner’s match and a separate recording with a confident court fit.

## Steps and dependencies

1. Keep the existing batch route. Court fitting starts on import and the near-side tracker makes one sequential pass when it has a confident fit. Keep the video and analysis on independent paths, with results aligned to the video’s presentation timestamps. [Playback decision](../decisions/0008-use-native-video-for-recording-playback.md)
2. Profile the current worker on a representative desktop and phone. Measure court lock time, decode and inference time, playback drops, result lag and movement accuracy. Include centered and rear-corner views. The previous desktop run tracked a 109.67-second clip in about 92 seconds. This provides a throughput baseline. That batch-only run published results after the pass.
3. Publish progressive player markers on recorded video as supported results arrive. The [progressive tracking plan](progressive-player-tracking.md) covers playback and seeking. For a later camera workflow, establish court geometry from a short startup window and monitor its confidence. Sample the court crop at about six frames per second as a starting point, keep at most one pending sample, and use source timestamps for tracking. When inference falls behind, take the newest sample and retain gaps in the movement coverage. Reacquire the court automatically if the camera moves. Keep video presentation independent of worker progress.
4. Compare incremental output with the batch baseline and independent labels. Proposed pilot targets on each tested device are fewer than 1% dropped playback frames and a 95th-percentile delay of 250 ms or less for near-side position updates after court lock. Record confidence gaps, identity switches and distance error before deciding whether to enable live estimates.

## Verification

The prior automatic replay could cover up to 179 px of the analysis section while scrolling a 1440 × 660 Chrome viewport. A production upload verified that the distance panel and court map sit alongside the video at that size and remain visible when scrolling or zooming. At 390 px they follow the playback controls, with status details below and no horizontal overflow. The Chrome tests also cover keyboard focus after local and linked import, progressive tracking results, and the active-play clock. The production build, type checking, all 126 unit tests and 21 Chrome tests passed.

On the owner’s long fragmented match, the old canvas player displayed its decoding layer 41 times over five seconds and covered the picture for 4.38 seconds. A standalone native Chrome playback of the same file presented 149 frames in five seconds with zero reported drops.

The production workspace advanced five seconds in five seconds both at the start and after seeking to frame 20,000. Chrome reported zero buffering events and the decoding layer never appeared during either sample. Chrome reported zero dropped frames in the isolated runs. With other browser tests running, Chrome reported five dropped frames in the first sample and zero in the second.

On the separate 109.67-second reference clip, a five-second sample during tracking and a second sample after completion each reported zero drops, buffering events and decoding covers. Tracking returned both near-side tracks in about 121 seconds under concurrent test load. The earlier 92-second run and this run show why real-time latency needs its own device benchmark.

`npm run typecheck`, `npm run build`, `npm run test:unit` (107 tests), `npx playwright test tests/e2e/automatic-court.spec.ts --workers=1` (3 Chrome tests) and `npx vitest run tests/reference` passed. The playback regression covers the source clock offset, the original rate, frame stepping and the last frame. A separate Chrome smoke at a phone-sized viewport exercised playback error recovery and source cleanup on session close.

On the owner’s 5,445-frame recording, a 36-step timeline drag previously hid the court in 47 of 51 sampled paints and issued 36 decoder reads with 35 cancellations. The revised viewer holds the last presented picture and its matching overlays and analytics while the decoder works on one frame at a time. Only the newest waiting target is kept. In the production Chrome preview with the new recording picker, the same drag kept the court visible in all 57 samples, with four reads, zero cancellations, and unchanged viewer bounds. Dragging from active playback also kept the court visible and landed on the selected frame. Browser regressions hold decoder requests to verify that the picture, timestamp, court, player marker, and analytics stay in sync before the latest selection appears, and verify that a frame-number edit persists during playback.

`npm run typecheck`, `npm run test:unit` (115 tests), `npx playwright test --workers=1` (19 tests), and `npm run build` passed for the replay controls and recording picker together.

### Player labels and court presentation

Automatic replay draws the fitted boundary and court markings over the video in cyan. Where the detector finds the net, it draws the posts and top tape in amber. The court and net follow the alignment of the displayed frame during playback, seeks, and zoom. The Court map draws its court lines beneath player trails and markers. Player labels use the top of the tracked person detection, and floor rings use the tracked ground positions. The replay interpolates head positions within supported track segments and applies the same frame alignment used for floor positions. Labels are omitted during tracking gaps.

Production Chrome verified both near-side labels above the players' heads on `aTuan.mp4` at frame 164. Playback started from that frame, and the Court map retained the tracked positions.

Production Chrome opened a mixed-doubles excerpt and showed the fitted lines, net posts, and tape at frame 93. The overlay remained visible at 150% zoom and during native playback. At frame 164 of `aTuan.mp4`, Chrome showed the court lines while net detection was unavailable. The paused-seek regression checks that the overlay stays with the displayed frame while the next selection decodes.

`npm run typecheck`, `npm run test:unit` (143 tests), `npm run build`, and `npx playwright test --workers=1 --retries=1` (22 tests on an isolated local port) passed for the video overlays.

### Play from the scrubber

Production Chrome on `aTuan.mp4` clicked the timeline from a paused frame, observed the native playhead advance beyond the selected time, clicked backward during playback and observed it advance from the earlier selection. Entering frame 164 paused for exact inspection.

## Handoff

The batch workflow covers automatic court and near-side movement. Court fitting on the owner’s long fragmented match still reports insufficient evidence, so use a known supported court view for the tracking performance comparison. The real-time work starts with the profiling and incremental prototype above.
