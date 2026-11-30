# SmartSmash goals

## App brief

SmartSmash analyzes badminton from a single original recording made with a phone or pocket camera. The player opens the video and gets a synchronized replay with court geometry and the metrics that the footage supports. The product should reach web, Android and iOS.

## Automatic analysis requirement

Opening the recording is the only input required to analyze it. Every user-facing analysis must estimate court or flight geometry and determine timing, player tracks, shuttle tracks, contacts and rally boundaries automatically wherever the metric requires them. A user never needs to calibrate a camera or court by hand, supply a timing manifest, pick a court, mark a point or confirm an inferred result. If the video provides insufficient evidence, show which result is unavailable and why. Hand annotations and timing fixtures serve as development and validation references.

## First milestone

Open a local AVC recording in the browser. Detect the active court, estimate the floor mapping and display the court lines in the replay's Court map. Start with a fixed camera behind the baseline, centered or off to either side. The camera can move between recordings. Test with partial markings, players crossing lines and a visible neighboring court. [Automatic court and rally analysis plan](docs/plans/automatic-court-analysis.md)

Track the players on the half of the court nearest the camera. Show estimated movement and coverage on the replay. Validate near-side tracking and distance across camera placements.

## Later milestones

Expand player tracking to the far half. Detect contacts and rally boundaries, then show counts, durations and synchronized replay. Validate physical smash speed and automatic fastest-smash ranking on recordings with sufficient image detail, verified timing and paired same-shot reference measurements. The existing 15–45 ms average speed definition is the validation target. [Smash metric](docs/decisions/0001-first-smash-metric.md)
