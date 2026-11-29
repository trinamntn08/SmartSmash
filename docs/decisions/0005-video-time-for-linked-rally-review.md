# 0005. Video time for linked rally review

## Context

An online MP4 can provide stable decoded frames and presentation timestamps even when its capture clock is unknown. Rally distances rely on image positions and court geometry. Smash speed also relies on a verified capture clock.

## Decision

Give decoded review sources an explicit timeline. A presentation source carries the exact file hash, track, sample identities, and video timestamps. Each frame has an empty capture time and the source has no capture map. A capture source enters through the existing source-linked manifest checks.

Use video time for linked rally playback, stroke timing, and coverage. Keep camera calibration and path distances tied to decoded frames. The 500 ms limit for connecting player marks applies on the active timeline. Expose the smash workflow only for capture sources. [Media evidence](0002-source-linked-media-evidence.md) · [Court floor calibration](0004-estimate-distance-on-the-court-floor.md)

Keep manually entered YouTube rally timestamps with the video reference. An attached MP4 has its own decoded timeline and can link back to the reference. Users enter frame marks on that timeline, since clips and published videos can start at different times or run at different speeds.

## Consequences

Standard slow-motion copies can be reviewed for manually marked paths within a continuous fixed-camera view. Their video-time coverage describes the presented clip. A matching verified capture source is required to measure shuttle speed.
