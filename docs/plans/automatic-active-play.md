# Automatic active-play timing

Opening a local or linked AVC recording starts a browser analysis pass. The replay shows elapsed active play for the displayed frame, and the export includes boundary timestamps, frame IDs, confidence, evidence and excluded gaps.

## Timing contract

Boundaries use integer microseconds on the normalized MP4 presentation timeline. The calculation supports variable frame spacing and sums only observed portions of active intervals, including the flight before a terminal landing. An interval with a missing boundary or an excluded internal gap is partial. The replay shows approximate timing after an unresolved gap and analyzing beyond the reviewed prefix. The export distinguishes supported presentation duration from estimated real duration. Real duration assumes ordinary playback and becomes unavailable when repeated motion frames indicate retiming. [Time-basis decision](../decisions/0009-use-presentation-time-for-automatic-active-play.md)

## Verification

The scoring pass used one independent visual labeling pass, with frame sheets at 5–6 fps and a 30 fps check around selected contacts and ends. Labels use replay PTS. Clip-edge truncation and an obscured end in development footage have missing boundary labels. The boundary matcher uses a ±250 ms tolerance and one-to-one pairing. A missed or withheld boundary reduces recall. Precision and the median absolute error are undefined without detections or matches, respectively. Per-rally duration error requires a start and end matched to the same rally.

| Clip | Role and conditions | Labeled play | Detected play | Signed total error | Serve matches | End matches |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Public women's singles | Development, one long rally, net exchange | 24.267 s | 19.833 s | −4.433 s | 0 / 1 | 0 / 1 |
| Club doubles, first 33 s | Development, partial edges, an obscured transition, burned-in clock | 30.900 s | 30.867 s | −0.033 s | 0 / 1 | 0 / 0 |
| Mixed doubles, source 80–115 s | Held-out, muted broadcast, six rallies and cuts between points | 16.633 s | Withheld | Unavailable | 0 / 6 | 0 / 6 |
| Adjacent-court doubles, first 28 s | Additional evaluation, active courts in depth, ends in play | 25.333 s | 25.867 s | +0.533 s | 0 / 1 | 0 / 0 |
| Rendered two-rally control | Production upload, recorded still, rendered flights, synchronized AAC impulses | 1.267 s | 1.267 s | 0 s | 2 / 2 | 2 / 2 |

The real clips yielded **0% serve recall (0 of 9) and 0% end recall (0 of 7)**. Every emitted real-footage interval had missing boundaries. Boundary precision, median boundary error and matched per-rally duration error are unavailable on these clips. The control had 100% precision and recall for both boundaries, 0 ms median absolute boundary error and 0 s duration error on each rally. The source for the singles check is the published An Se Young–Akane Yamaguchi excerpt. [Source clip](https://github.com/Danielcook234/badminton-analysis/blob/main/rally1.mp4)

The club total had offsetting errors across the two exchanges. The adjacent-court estimate began at 0.667 s, approximately 1.97 s before the target serve, and later excluded observed play. The muted broadcast was withheld because several court outlines fit. The separate 3× slow-motion derivative reached the replay in the retiming-suspected state and withheld real duration. Synchronized audio corroborated all four visual boundaries in the control. Its silent counterpart recovered the same four boundaries from vision alone. Separate held-out side-view and cropped-court clips both withheld timing because stable court lines were unavailable. The mute and retiming derivatives were made locally with FFmpeg. Raw recordings, extracted excerpts, visual labels and generated data stay outside Git.

### Replay checks

- Production Chrome opened the control through **Load local file**, confirmed both intervals and exported their source SHA-256 and frame IDs. Seeking across the first serve, the break and the second rally showed 0.0, 0.2, 0.6, 0.9 and 1.2 seconds at the selected displayed frames.
- The deterministic Chrome regression drives progressive worker messages through upload and playback. It checks that the clock advances during play, holds through breaks and pause, updates on stepping and seeking, and shows analyzing beyond coverage. It also verifies a partial rally, an excluded cut gap and the source-linked JSON download.
- Unit checks cover irregular PTS, missing observations, motion-only evidence, truncated and cut intervals, and a synthetic visual serve-to-landing sequence. A real cut that preserves the initial court mapping should still be checked against independent time labels.

Type checking, 126 unit tests, the production build, the public Collet reference check, and all 21 Chrome tests passed on the integrated baseline.

### Limits

The current detector is an experimental estimate. It uses a fixed or nearly fixed viewpoint, court alignment, player boxes and coherent contrasts across several shuttle frames. Sharp clothing highlights and adjacent-court activity can resemble a flight. Small, blurred, obscured or low-contrast shuttles fragment otherwise continuous play. The end estimator looks for visible landing evidence, so decisive faults and failed returns with hidden shuttle motion may end a partial interval without a confirmed boundary. Repeated-frame detection catches some visibly retimed recordings. Smooth retiming without a known mapping can pass the presentation-time assumption. The small benchmark provides no basis for a production boundary-accuracy claim.

[Replay regression](../../tests/e2e/active-play.spec.ts) · [Benchmark command](../../DEVELOPMENT.md#automatic-active-play-timing)
