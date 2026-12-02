# 0013. Host SmartFlow in a dedicated Chrome window

## Context

The R&D workspace needs Studio Engine-style graph editing, split displays, source-frame inspection and execution profiling. SmartSmash's AVC and analysis workers already share the browser presentation index. The checked Studio Engine widgets and their copies in the standalone SmartFlow repository have a proprietary notice.

## Options considered

An end-to-end C++/Qt app would need its own inference and frame mapping. A Qt shell could use a browser analysis bridge, with a message contract to synchronize displayed frames and overlays across hosts. A dedicated Chrome window can share the existing frame and analysis paths directly.

## Decision

Use a separate TypeScript and React R&D entry launched in Chrome app mode on Windows. The launcher hosts its built assets and model at a stable loopback origin with a dedicated Chrome profile under the Windows user's local app data. SmartFlow saves the current workspace in that origin's local storage. The build and model copies use a temporary session folder. Implement the reference interactions with SmartSmash-owned controls and assets. Keep the portable graph, workspace layout and transient execution records separate.

## Consequences

The first milestone uses the existing browser media, analysis and playback contracts and benefits from the same supported AVC input. A native shell can be reconsidered if a measured desktop interaction or packaging requirement warrants the added process and frame mapping work. [Implementation plan](../plans/rd-pipeline-builder.md)
