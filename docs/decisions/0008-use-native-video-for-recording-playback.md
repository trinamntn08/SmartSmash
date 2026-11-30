# Use native video for recording playback

## Context

The automatic workspace requested a single WebCodecs frame every time the playback clock advanced. A request could need to decode from an earlier keyframe, and the viewer covered the picture until each requested frame arrived. The analysis worker already makes a separate sequential pass and can run independently of the display.

## Decision

Play the imported file through a local browser video element and use frame callbacks to synchronize the playhead and analysis overlays. Preserve the indexed frame decoder for paused inspection and the verified capture workflow. The presentation adapter carries the offset between indexed time and the media element’s timeline, including the nonzero first PTS of the owner’s fragmented recording. [Frame callback API](https://wicg.github.io/video-rvfc/)

## Consequences

Playback can begin during automatic analysis. The browser manages frame pacing and buffering. Paused frame lookup remains exact. Inference continues to use indexed presentation timestamps. A future live route can deliver timestamped results progressively without controlling video playback. [Playback and real-time plan](../plans/recording-playback.md)
