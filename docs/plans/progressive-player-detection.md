# Progressive player detection in SmartFlow

## Outcome

Start the selected player detector once alignment has checked its first sampled frames. Show exact-frame boxes in SmartFlow while the remainder of the recording is still being aligned.

## Implementation and verification

1. Let an opted-in graph consumer read successive cumulative values from one required input. Keep final dependencies, caching, cancellation and diagnostic timing authoritative.
2. Stream ordered frame evidence between the browser alignment and detector jobs. Use one scan per job and verify frame IDs, timestamps, offsets and settings against the wired branch.
3. Exercise the graph and frame viewer while alignment is still running. Compare completed output with batch processing, verify cache reuse and cancellation, and run the portable engine, unit, Chrome and build checks.

## Verification

On the 5,445-frame recording with the full-frame detector, Chrome showed both steps running 4.93 seconds into the run. The viewer showed five boxes on frame 1 at 8.55 seconds. Alignment finished at 108.89 seconds. These timings describe one run during local verification.

All seven final stage outcomes matched the SHA-256 digests of the serialized outcomes from `aa69d70`, including 5,157 boxes across 1,090 sampled frames. All seven nodes reused their results on rerun. Cancelling near-side detection after its first four boxes cancelled both active steps and removed their provisional overlays. A fresh run produced the same first four boxes.

On `aTuan.mp4`, the full-frame detector at a 700 ms sampling interval produced the same 100 samples as batch inference using the same alignment. Concatenating the preview batches reproduced the complete output. Controlled Chrome tests also checked exact-frame boxes through the detector and replay nodes, inspecting ahead of the detector, cancelling the run and running it again.

Type checking, all 209 unit tests in the current checkout, all 34 Chrome tests, and both production and SmartFlow builds passed. The two SmartFlow journey tests also passed against the final worker and runner changes.
