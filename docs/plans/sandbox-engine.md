# SmartFlow Sandbox integration checklist

## Tested pair and ownership

SmartSmash started clean on `feat/sandbox-engine` at `65724e3`. Sandbox started on
`feat/portable-scheduling` at `612243f`. The [engine change](https://github.com/trinamntn08/SmartFlow-Sandbox/commit/0b5bd7866b9516ae1f2df082388bfe382f4e66b6)
landed first. The [dependency lock](../../integrations/smartflow-desktop/sandbox.lock.json)
records that commit, ABI 1, graph schema 2, compiler and WebAssembly digest.
The reviewed [SmartSmash integration](https://github.com/trinamntn08/SmartSmash/commit/287edaccac61ebe6d0882ef5bf665bbb86f8fdd0)
introduced this lock. Both repositories merged the tested pair into `main`.
Use `git log -1 --format=%H -- integrations/smartflow-desktop/sandbox.lock.json` for the
latest pairing. After a later update, use the same command with `--skip=1` for the previous pairing.

| Owner | Files and responsibility |
| --- | --- |
| Sandbox domain builder | Shared C++ dispatch and portable engine, host interface and native tests |
| SmartSmash domain builders | WebAssembly bridge in `src/flow`, browser-backed desktop operations, focused tests |
| UI builders | Windows host, native process lifetime, browser file exchange and editor tests |
| Test engineer | Disposable production parity checks on the baseline and candidate |
| Primary | Dependency and build integration, desktop catalog and launch, platform checks, documentation and Git |

## Build and update

1. Build the Windows SDK and the freestanding module from the same Sandbox revision. Run
   the Sandbox Release tests, installed Python checks, external Qt example, and
   [portable proof](https://github.com/trinamntn08/SmartFlow-Sandbox/blob/0b5bd7866b9516ae1f2df082388bfe382f4e66b6/tests/portable.mjs).
   The reviewed engine passed 10 CTest suites, 29 Python checks in each interpreter and the
   installed example. The independent Sandbox reviewer approved the staged changes against
   `612243f`. The first MSVC link overlapped an API edit. Rebuilding after the edit passed.
2. In a separate SmartSmash worktree try a candidate lock. Run `npm ci`, then
   `npm run sandbox:prepare -- --desktop` on Windows. The build downloads the exact
   commit into a revision-specific directory. The SDK receipt at
   `.tmp/smartflow/<commit>/sdk/installed.json` records the local library digests.
   Windows library hashes depend on the toolchain. Verify the module SHA-256 against the
   lock and compare the ABI and saved-file versions. Keep ordinary builds on the previous
   pin until both builds and platform trials pass. See [launch instructions](../../DEVELOPMENT.md#native-smartflow-editor).
3. Recheck old browser drafts, schema 2 workspaces, the Qt pilot and all four R&D presets.
   Compare ordinary replay, incomplete evidence, cancellation, offline APK import, seeking
   and playback on identical fixtures. Only then change the lock. Roll back by reverting
   the paired integration and running `npm ci`. Before this first integration, `65724e3`
   contains the previous TypeScript scheduler.
4. Distribute source pins and build locally. No standalone binary release or license grant
   is included. Check the upstream project, Qt, bundled Python and optional model terms
   before redistributing binaries externally.

## Recheck the Windows host

Run the following from the repository root in PowerShell after [development setup](../../DEVELOPMENT.md#development). The launch step builds the host and opens it. Close the editor before running CTest. The SDK ships the Windows platform plugin. Keep the environment settings in this shell.

```powershell
npm.cmd run smartflow:desktop
$pin = Get-Content integrations/smartflow-desktop/sandbox.lock.json -Raw | ConvertFrom-Json
$bin = (Resolve-Path ".tmp/smartflow/$($pin.commit)/sdk/bin").Path
$env:PATH = "$bin;$env:PATH"
$env:QT_PLUGIN_PATH = $bin
$env:QT_QPA_PLATFORM_PLUGIN_PATH = "$bin/platforms"
$env:QT_QPA_PLATFORM = 'windows'
ctest --test-dir .tmp/sandbox/desktop -C Release --output-on-failure
```

Check both `desktop-host` and `desktop-integer`. Then use the [workflow exchange instructions](../../DEVELOPMENT.md#native-smartflow-editor) to export a Windows workspace, change a setting in Chrome and reopen the saved copy in Windows.

## Acceptance and evidence

- The Windows, Chrome and offline Android test hosts produced 2, 4 and 6 during Count,
  only 2 on cancellation and then 2, 4 and 6 on a fresh instance. Failed required input
  blocked its consumer. Optional and independent operations completed. A competing wire
  could not displace a producer. Cancellation preserved an already finished step.
- On the same 105-frame doubles excerpt, Chrome matched the original court, all 13 player
  marks, 105 shuttle rows including 68 observations, the partial rally from 833333 to
  3466667 µs, downloaded rally JSON, and seeks to frames 1, 52 and 105. The 48-frame
  insufficient-evidence control also matched at the start, middle and end. Saved Full
  badminton matched all 12 artifacts, including the withheld contact reason.
  Both cancelled runs left ten steps cancelled and none waiting or running.
- On this loaded Windows laptop, opening through final replay took 16.149 s before and
  17.864 s after. The R&D run took 18.284 s before and 12.515 s after. These single runs
  establish functional parity only. The Qt host launches a separate Chrome process for
  browser-backed operations. Native Near side took 43 s and Shuttle comparison took 226 s.
- A native FFmpeg pilot detected the court. Near side, Full badminton, Shuttle comparison
  and Flight laboratory completed 7, 12, 15 and 14 operations respectively. In Chrome,
  exporting all four imported workspaces preserved their JSON. Editing the sampling
  interval from 166667 to 200000 µs, exporting and reopening in Qt preserved the seven
  positions, wiring and new setting. A Windows UI Automation trial verified keyboard
  access to Open recording, ran a control giving 21 and observed the stale result disappear
  when the file changed. An early test requested an absent offscreen plugin. The launcher
  and hidden-desktop tests select the SDK's Windows plugin.
- Red tests observed zero Sandbox instances, absent desktop operation results, missing
  native step registration and rejected schema 2 imports. The catalog test initially had
  no desktop catalog. The corrected bridge, worker, host and exchange tests passed.
  The independent domain tester's required-input trial produced 21, a blocked result with
  the original reason, then 21. Rejected wiring preserved the active graph, library and
  settled samples. Restoring it recovered both timelines.
- Independent UI testing found disconnected workflows could be exported but could not
  reopen. The new Chrome test reproduced both enabled commands. Both are now disabled
  with a diagnostic and an editable draft option. Reconnecting restored export.
  The UI tester rechecked the correction and found no remaining defect.
- A separate pinned checkout built both outputs without a sibling repository. The module
  was 25,614 bytes and matched the lock. The fresh Windows SDK library SHA-256 values were
  `1559a293840c534fc234154b55cd1aa34fb283cc643503f34e1d5bc3f00dd80c` for Flow and
  `1b93354d24e0ae5d46182f6686a3fb629235e176d5236ec27af946a62adb018b` for the widget.
  The launcher detected a court, the host CTest suite passed and the edited browser
  workspace completed all seven steps with the new interval against this SDK.
- On the Android 35 emulator with airplane mode on and Wi-Fi off, the v2-signed debug
  preview opened the same 105-frame video through the system picker, displayed the court
  and player labels, reported one partial rally and played to frame 105. The APK grew from
  14,074,137 to 14,078,226 bytes. The local proof activity cold launch took 2.4 s versus
  2.8 s for the previous preview. The full preview took 7.7 s during a concurrent native
  build. The emulator showed a system UI timeout during boot and took several minutes
  to analyze the file. No physical device or startup performance claim.
- The previous and candidate APKs both showed the partial rally starting at 0.10 s and
  lasting 3.37 s on that emulator. Chrome and Android already differed on the start time.

## Final verification and review corrections

- Run `npx vitest run --dir tests/unit` with the `sandbox-engine`, `desktop-operation`,
  `desktop-catalog` and `sandbox-exchange` test names to repeat the focused checks above.
  Run `npx playwright test tests/e2e/sandbox-exchange.spec.ts --workers=1` for the
  browser import and export cases. In a separate production trial, Escape restored
  menu focus, undo disabled both exports again and redo restored them through reload.
- Independent review caught a relative recording path passed unchanged to the worker
  and fractional values accepted in integer fields. Before correction, `desktop-host`
  passed a relative Unicode name and accepted a factor of 3.5. `desktop-integer` let
  the inspector apply a 166667.5 µs interval. Both now pass with
  `ctest --test-dir .tmp/sandbox/desktop -C Release --output-on-failure` using the pinned
  SDK bin directory on PATH and its Windows platform plugin. The integer test covers
  the SDK inspector field names and labels that the host depends on.
- The normal launcher detected the court with a relative recording path and the
  browser-edited workflow completed seven steps at 200000 µs. On a private Windows
  desktop, **Cancel pipeline** stopped a live FFmpeg decode and left no child processes.
  Replacing the recording during a slow test operation cancelled it and its child.
- A fresh `npm ci` reproduced the module checksum. Type checking, both production builds,
  75 Chrome cases and 373 unit tests passed. Three court tests timed out under concurrent
  MSVC and emulator load. The serial rerun passed with the original timeouts using
  `npm run test:unit -- --dir tests/unit --maxWorkers=1`. The unscoped reference command
  included 47 unrelated copies without fixtures. `npx vitest run --dir tests/reference`
  passed here. The SmartFlow build retains its large-chunk warning.
