# SmartSmash

SmartSmash turns a badminton recording into a match you can explore. Open a video filmed from behind the baseline, pause at a return, and see where you and your partner were standing. The court map and movement estimates follow the replay as you move through a rally.

![SmartSmash Pipeline Builder showing the mixed-doubles semifinal with detected court lines on the left and the analysis steps on the right](docs/images/mixed-doubles-pipeline.webp)

*The mixed-doubles semifinal at Vietnam’s 2026 National Sports Games, paused at 38 seconds. The court outline on the left is the result of the selected Court fit step on the right.*

## What you can see in a match

- **Court position.** SmartSmash finds the playing court automatically. Step through the video with court lines over the picture, or use the overhead map to follow the players nearest the camera.
- **Movement between shots.** See how far each near-side player traveled. Each distance estimate includes tracking coverage, so you can tell how much of the recording supports it.
- **Time in play.** Follow the estimated active-play clock as you watch, then inspect the rally intervals to see where play started and stopped.

## Where it runs

Players can open a local H.264 MP4 in the **desktop browser** or use the **offline Android preview** courtside. Both analyze the recording on the device. A fixed camera behind the baseline gives the clearest view.

For people developing badminton analysis, the **Windows Pipeline Builder** takes the visual workflow idea from SmartFlow and applies it to match footage. Select a step to inspect its result on the original frame, or compare two player detectors on the same rally. A native desktop viewer also lets you step through recordings with court and player overlays. [Explore SmartFlow](https://github.com/trinamntn08/SmartFlow)

## In development

Today, tracking focuses on the half nearest the camera. Contact counts are experimental. The next milestones are far-side tracking and physical smash-speed estimates on recordings with verified timing and flight geometry. [Project goals](GOALS.md) · [Current progress](docs/status.md)

<a id="development"></a>

## Try SmartSmash

[Run the browser replay](DEVELOPMENT.md#development) · [Build the Android preview](DEVELOPMENT.md#browser-and-android-previews) · [Open the Pipeline Builder](DEVELOPMENT.md#local-pipeline-builder)
