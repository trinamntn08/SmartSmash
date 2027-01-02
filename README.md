# SmartSmash

SmartSmash turns a badminton recording into a match you can explore. Open a video filmed from behind the baseline, pause at a return, and see where you and your partner were standing. The court map and movement estimates follow the replay as you move through a rally.

![SmartFlow with the workflow editor and step timings on the left, player detections over the replay in the center, and a court map on the right](docs/images/smartflow-near-side-players.png)

*The Near-side players workflow is running on a match from Vietnam’s 2026 National Sports Games. The red dot on the court map marks the position of Player 1 in the replay.*

## What you can see in a match

- **Court position.** SmartSmash finds the playing court automatically. Step through the video with court lines over the picture, or use the overhead map to follow the players nearest the camera.
- **Movement between shots.** See how far each near-side player traveled. Each distance estimate includes tracking coverage, so you can tell how much of the recording supports it.
- **Time in play.** Follow the estimated active-play clock as you watch, then inspect the rally intervals to see where play started and stopped.
- **Match summary.** Check recording quality, follow the visible shuttle and play rally highlights. Export a timestamp playlist or a silent clip on supported browsers. Turn on session history to keep summaries on this device.

## Where it runs

Players can open a local H.264 MP4 in the **desktop browser** or use the **offline Android preview** courtside. Both analyze the recording on the device. A fixed camera behind the baseline gives the clearest view.

**SmartFlow** is the local workflow editor for SmartSmash on Windows. Select a step to inspect its result on the original frame, or compare two player detectors on the same rally. A native desktop viewer also lets you step through recordings with court and player overlays.

Run `npm.cmd run smartflow` and choose **Shuttle comparison** or **Flight laboratory**. Follow the [experiment guide](docs/flight-lab.md) to prepare the optional local models, compare tracking methods or run the flight controls. Ordinary replay needs none of these research assets.

## In development

Today, tracking focuses on the half nearest the camera. Contact counts are experimental. The next milestones are far-side tracking and physical smash-speed estimates on recordings with verified timing and flight geometry. [Project goals](GOALS.md) · [Current progress](docs/status.md)

<a id="development"></a>

## Try SmartSmash

Use Node 24, Git and Python 3.11+ with pip. `npm ci` prepares the [pinned Sandbox engine](integrations/smartflow-desktop/sandbox.lock.json) from source. The first install downloads the pinned Git revision and a project-local Zig toolchain. Subsequent installs verify the cached WebAssembly checksum. The install builds the matching [TypeScript SDK](src/flow/README.md) locally. After pulling a dependency update, run `npm run sandbox:prepare`.

On Windows, `npm.cmd run smartflow:desktop` opens the native Qt editor. `npm.cmd run smartflow` opens the browser editor. Both use the same badminton catalog. See [Windows prerequisites and workflow exchange](DEVELOPMENT.md#native-smartflow-editor).

[Run the browser replay](DEVELOPMENT.md#development) · [Build the Android preview](DEVELOPMENT.md#browser-and-android-previews) · [Open SmartFlow](DEVELOPMENT.md#local-smartflow) · [SmartFlow codebase](docs/smartflow-architecture.md)

Contributors can use the [shared agent workflow](docs/agents/workflow.md) in Codex, Antigravity and Claude Code. Edit the [project notes](docs/agents/project.md) for SmartSmash-specific guidance. The [agent configuration](docs/agents/template.lock.toml) pins the shared template release. Run `python -B tools/agent_config/verify.py` and the [setup checks](docs/agents/workflow.md#maintain-this-setup) with Python 3.11+. Verification works offline. See [updating the shared configuration](tools/agent_config/README.md#compare-and-update-projects) for release changes.

Ask about a system, module or code flow to use the [explanation skill](.agents/skills/smartsmash-explain/SKILL.md). With Archify installed, the skill opens an interactive diagram in a writable session by default. Ask for text only to stay in chat or request a saved guide.

## License

The [MIT License](LICENSE) covers original SmartSmash code. Third-party dependencies, model weights, and bundled tools retain their own licenses. See the [Project Starter notices](integrations/project-starter/THIRD_PARTY_NOTICES.md) and the license files alongside its document skills. Rights to match footage, including the frame shown above, remain with their respective owners.
