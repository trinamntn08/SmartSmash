# Adopt the shared SmartFlow SDK

## Outcome and scope

Start from clean SmartSmash 0c06461 on refactor/consume-smartflow-sdk and Sandbox dcf1b2f on feat/shared-smartflow-sdk. The existing browser, Windows and offline entry points must keep opening recordings. Workflows with valid settings must run unchanged. Fractions in integer fields, invalid wiring and cycles must be rejected. Preserve earlier drafts, cache reuse, progress and cancellation.

## Steps and dependencies

The native builder owns integer rules and external processes. The interface builder owns inspector feedback, workspace exchange and the Windows entry point. The portable builder owns graph validation, ABI limits and the TypeScript runtime. The primary integrates shared defaults, packages the upstream SDK, updates the tested pin, verifies both hosts and coordinates review. Keep React and Qt rendering in their respective hosts.

## Verification and handoff

SmartSmash consumes [Sandbox 9efb7b4](https://github.com/trinamntn08/SmartFlow-Sandbox/commit/9efb7b46bf2b011752b93244c30136d2910af479). The same lock selects the native SDK, TypeScript sources and WebAssembly module. A fresh installation fetched that commit, reproduced the locked checksum with Zig 0.14.1 and loaded the generated package. The [platform checklist](sandbox-engine.md) covers builds, import, replay, invalid graphs and installed checks.

- The old host failed the SDK identity check and ignored the engine pin in build provenance. Both checks now pass. Without the local workaround, the old Windows inspector accepted 166667.5 in an integer field. The pinned SDK rejected it. Both desktop tests passed, including child process cleanup on cancellation. The normal launcher detected the court and the Chrome-edited workspace completed all seven steps at 200000 µs.
- Independent Sandbox review found dropped workspace metadata and a preview hiding newer partial results. The SDK now has regression tests for both. Preserving metadata exposed a SmartSmash autosave writer ID on export. Two Chrome cases and both file and autosave unit cases reproduced the leak. SmartSmash now removes the revision when reading a document. It also consumes the legacy Results layout marker once.
- All 75 Chrome cases passed across runs, including all 12 exchange and restoration cases after the fix. Three focused runs covered cancellation, replacement and cache reuse. Type checking, both production builds and changed-line clang-format 16.0.5 passed. The editor build still warns about its large chunk.
- Production Chrome matched the earlier replay, no-court result, rally export, workspace and all 12 Full badminton outputs on the local comparison fixtures. All four presets survived exchange unchanged. Keep recordings and generated outputs outside Git.
- Three court tests timed out while other builds and tests were active. The serial rerun passed all 378 unit tests with the original timeouts using `npm run test:unit -- --maxWorkers=1`. The public reference test passed with `npx vitest run --dir tests/reference`.
- The Android 35 emulator had a System UI timeout on startup. After recovery the preview opened the 105-frame recording from the picker with airplane mode on and Wi-Fi off. It played to the end, sought back to frame 70, detected the court and completed player tracking. The partial rally started at 0.10 s and lasted 3.37 s, matching the prior emulator result. Physical Android hardware and Linux were not tested locally.
- Independent SmartSmash review found that moving a node and zooming dropped nested workspace metadata. A Chrome import, edit and export test reproduced both losses. The editor now merges the new coordinates into the stored objects. The same test preserved the node color and viewport grid setting after the edits.
