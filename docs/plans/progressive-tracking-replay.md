# Progressive tracking and replay in SmartFlow

## Outcome

Track players as detection samples arrive and display the available court, boxes and player identities through the connected replay node. The Gantt shows when each step is actually producing evidence. Final results and saved graphs stay compatible with the previous release.

## Implementation and verification

1. Run incremental tracking alongside the two media workers. Keep a single tracker per invocation and feed it ordered samples. Publish tracks only once the observations support them.
2. Derive a provisional replay summary from the available connected inputs. Optional branches can finish later. Compute and cache the final result with its terminal dependency keys.
3. Check source-frame overlays during a live run, cancellation, cached reruns, and final output parity. Exercise the normal SmartFlow UI on a local recording.

## Verification

On the 5,445-frame recording in Chrome, replay started at 5.23 seconds and tracking at 9.08 seconds. The viewer showed Player 1 on frame 1 at 10.95 seconds. Alignment finished at 96.85 seconds. All seven terminal stage outcomes matched the previous build by SHA-256, including 1,090 detector samples and 5,157 boxes. All seven stages reused their cached results on the next run.

The browser regression checked raw boxes before the first identity, player labels within the supported interval, seeking past that interval, replay output, and cancellation followed by a fresh run. Cancelling the real recording during tracking also removed its provisional overlays.

Type checking, all 214 unit tests, the Chrome suite, the production build and the SmartFlow build passed.
