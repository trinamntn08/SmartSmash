# Shared workflow editing and operations

Start from clean SmartSmash db58d8a on refactor/shared-workflow-editing and Sandbox 9efb7b4 on feat/workflow-editing-sdk. Keep the existing browser, installed Windows and Android entry points.

| Phase | Responsible builder | Expected behavior |
| --- | --- | --- |
| 6 | Portable and interface | SDK graph mutations preserve rejected wiring and allow repairs to unfinished drafts. Both editors use compiled limits. |
| 7 | Interface and primary | Shared canvas calculations avoid ten-input cards, anchor zoom at the cursor and center the fitted graph. |
| 8 | Portable and native | Resolve versions, settings and required inputs once. Editable native drafts can contain unavailable steps. |
| 9 | Native | Node and Python accept valid events and reject malformed sequences. Cancellation stops descendants. |
| 10 | Interface and primary | Browser history keeps recent edits and preserves later view changes. Qt retains project-specific scope. |

The primary owns shared defaults, TypeScript workspace exports, pin, documentation, installed checks and publication. Keep browser storage, media checks, recording services and presentation in SmartSmash. Run standalone SDK checks, both host suites, browser tests, replay comparison and offline verification before publication.

The [Sandbox integration](https://github.com/trinamntn08/SmartFlow-Sandbox/commit/fdf17d0409a611490c3caad3af36d26b027d9c40) includes the reviewed SDK and a concurrent configuration and CI update. The SmartSmash branch advanced to `b8898b5` for the corresponding configuration update before staging. Application files were unchanged by that update. The new lock reproduced the original ABI 1 module checksum and uses graph schema 2.

## Regression evidence

- Chrome previously placed a new detector over the ten-input replay and accepted a 257th edge. The new tests failed on those behaviors, then passed with the shared APIs. All 77 Chrome tests passed. Two additional trials checked centered fit and identical exported positions and viewport through undo and redo. Both browser and installed Qt trials used a 312-unit vertical separation.
- The browser desktop adapter previously accepted an inherited recording input. The new test requires an own input value. The SDK checks required inputs and awaits host validation. Two isolated trials recovered a duplicate-ID draft, preserved its wire, rejected the missing input after disconnect and returned 14 after reconnecting.
- The native builder reproduced an extra accepted worker result and the missing draft API before migrating the Windows adapter. The SDK checks field types on supplied settings and leaves missing connections and unavailable methods editable.
- Independent SDK review prompted regressions for asynchronous input validation, in-flight cancellation, class-based host access and callback identity. The corrected SDK passed the standalone suites and all 380 downstream unit tests. The public reference test passed. Both Windows host suites passed twice against the installed SDK. Two instrumented trials confirmed exit code 3, no downstream call and a successful retry yielding 7 and 21.
- The SmartSmash reviewer requested a control for a valid success reply followed by a nonzero exit. The desktop test now confirms the host discards the value and publishes no downstream output. The pinned checkout passed clean installation, type checking and both production builds. The editor build retains its chunk size warning. All four presets survived exchange and production replay matched the baseline, including all 12 Full badminton outputs.

## Platform checks

The pinned Windows launcher detected the court and reopened the edited workspace. All seven steps finished with a sampling interval of 200000 µs. Both host tests passed again against the published revision.

The Android 35 emulator ran offline with Wi-Fi off. Both trials played the 105-frame recording through the last frame. In the first trial, playback and seeking occurred during analysis and the court was unavailable. After restarting the app and allowing analysis to finish before playback, it detected the court, completed player tracking and reported one partial rally starting at 0.10 s and lasting 3.37 s, matching the prior emulator result. The cause of the first miss is unresolved. Recheck concurrent playback and seeking on a physical device. Physical Android hardware and Linux were not tested locally.
