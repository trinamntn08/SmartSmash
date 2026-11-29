# Video link import

## Outcome

Players can paste a video link into SmartSmash and see what they can do with it before opening a clip. Start on desktop Chrome. Use YouTube links for reference playback, and let direct MP4 links open the rally editor when the browser can read and decode the file. A qualifying original recording can also support the existing smash speed workflow.

## Scope and acceptance criteria

| Source | What the player can do | Requirements |
| --- | --- | --- |
| YouTube video URL | Open the video at the supplied timestamp and keep user-entered rally bookmarks or notes with the reference. Use the official embedded player when available, with **Open on YouTube** as a fallback. | One video per link. Embedded playback depends on YouTube availability and player requirements. |
| Direct HTTPS MP4 URL | Mark rally bounds and strokes on decoded frames, calibrate the court, and estimate player distance with the same map and trails as file review. | The host allows browser access to the bytes through CORS, the file fits the supported decode limits, and the selected segment shows a fixed camera view. Display **Video time** and label coverage on that same timeline. |
| Direct MP4 with matching capture evidence | Use the same qualified speed workflow as a local recording. | The existing evidence checks must match the exact bytes, track, and verified capture clock. Local selection of the timing manifest is sufficient for the first release. |

The YouTube player exposes elapsed playback time and seeking, which may land on a keyframe. Use it to play and navigate reference footage. Keep SmartSmash's reference notes and bookmarks outside the player and link to YouTube for playback when embedding is unavailable. Frame extraction and capture-time validation belong to the MP4 route. [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) · [YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies/)

The first release supports final file links that return an MP4 directly. For share pages, expired links, and hosts that block reads, explain the available next action, such as providing a direct file URL or opening the original MP4 locally. Keep the current recording and its marks when opening a new link fails or is canceled.

## Steps and dependencies

1. **Add the link entry point.** Put **Open link** beside the existing demo and file inputs and make it reachable from an active review. Parse YouTube watch, `youtu.be`, Shorts, and embed links with optional start times. Normalize them to a video ID and starting time. Accept direct HTTPS media URLs and show the connection or validation result in the same form. Reject invalid addresses and unsupported source types before loading a player or decoder.
2. **Ship YouTube references.** Store the video reference and user-entered timestamps or notes in the session. Offer **Open on YouTube** at the selected timestamp. For in-app playback, test the official IFrame player on the planned browser origin and satisfy YouTube's client identification, privacy, and Made for Kids requirements. Start playback only on user action and keep the provider controls visible. Keep the reference usable if playback is restricted or the player fails to initialize. [YouTube player requirements](https://developers.google.com/youtube/terms/required-minimum-functionality) · [YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies/)
3. **Open direct MP4 links in the rally editor.** Fetch file bytes from the host in the browser after the user submits the link. Use an abortable transfer with a byte limit, a timeout, and credentials omitted. Reuse the existing AVC demuxing and frame decoder where they support ordinary recordings. The current worker checks for a specific synthetic fixture and requires its manifest, so separate presentation-frame decoding from capture evidence validation before connecting the link input to the reviewer. Keep signed URL parameters in memory for the transfer. [Media evidence decision](../decisions/0002-source-linked-media-evidence.md) · [HTML Standard on cross-origin media](https://html.spec.whatwg.org/multipage/media.html)
4. **Check the timeline before enabling measurement.** Use decoded sample identities and presentation times for manual strokes and distance estimates from marked positions. Report gaps and coverage in video time, especially for edited or slowed clips. Preserve the timeline type in the review model and any export. Enable smash measurement only with matching capture evidence. Phone recordings depend on the capture qualification in the first measurement plan. [Court floor calibration](../decisions/0004-estimate-distance-on-the-court-floor.md) · [Smash metric](../decisions/0001-first-smash-metric.md) · [First measurement plan](first-measurement.md)
5. **Qualify the platforms.** Verify desktop Chrome first, then mobile Chrome. Treat the Android app as a separate release step because its current WebView host serves offline assets and the APK has no internet permission. Exercise link playback and decoding on a physical device before adding the online routes there. [Android preview decision](../decisions/0003-package-the-android-preview.md)

## Verification

- Unit-test link classification, timestamp normalization, malformed addresses, and the capabilities available for each source.
- Test YouTube loading, timestamp navigation, and fallback with a stubbed player. Smoke-test an embeddable video on the intended origin before claiming in-app playback.
- Serve controlled MP4s from a second origin. Exercise CORS-enabled downloads, blocked reads, expired or unauthorized URLs, HTML share pages, unsupported codecs, cancellation, and the byte limit. Verify that a failed import preserves the active review.
- Use a fixed-camera fixture with a known path to test court distance and stroke counts on presentation frames. Confirm that an edited or retimed clip stays on **Video time** and that smash speed appears only with matching verified capture evidence. Check that signed link query strings stay out of diagnostics and exports.
- Run the existing demo, file import, and rally browser tests along with the new link journeys. Verify the Android offline demo as part of any device release.

## Handoff

The current rally reviewer is on `feat/rally-analysis` at `541f5e0`. Begin with the URL entry and YouTube reference journey. Before promising analysis of ordinary MP4 links, prove that a CORS-readable AVC file can supply stable frame identities and presentation times through the existing decoder components.
