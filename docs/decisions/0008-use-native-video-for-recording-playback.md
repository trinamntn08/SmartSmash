# 0008. Use native video for recording playback

## Context

The automatic workspace requested a single WebCodecs frame every time the playback clock advanced. A request could need to decode from an earlier keyframe, and the viewer covered the picture until each requested frame arrived. The analysis worker already makes a separate sequential pass and can run independently of the display.

## Decision

Play the imported file through a local browser video element and use frame callbacks to synchronize the playhead and analysis overlays. Preserve the indexed frame decoder for paused inspection and the verified capture workflow. The presentation adapter carries the offset between indexed time and the media element’s timeline, including the nonzero first PTS of the owner’s fragmented recording. [Frame callback API](https://wicg.github.io/video-rvfc/)

## Consequences

Playback can begin during automatic analysis. The browser manages frame pacing and buffering. Paused frame lookup remains exact. Inference uses indexed presentation timestamps. The recording worker publishes intermediate player tracks with presentation-time bounds, and the viewer displays markers only within those bounds. Playback runs independently. Distance, coverage and the court map use the same tracked positions as the displayed frame. Interim estimates update as tracking progresses. [Playback and real-time plan](../plans/recording-playback.md)
