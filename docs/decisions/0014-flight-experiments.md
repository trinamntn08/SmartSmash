# 0014. Separate single-camera flight estimates from measured smash speed

Accepted for local experiments. [Measurement definition](0001-first-smash-metric.md) and [evidence identity](0002-source-linked-media-evidence.md) remain in effect.

## Decision

SmartFlow exposes `flight.fit@1` with output `flight-estimates@1`. Every result is development evidence on the presentation clock. Neither a low pixel error nor a converged reconstruction supplies an independent capture clock, scale check or observed cork center. An ordinary MP4 can support replay and still leave every speed unavailable.

The doubles court is 6.10 by 13.40 m. Origin is the near left corner, X across, Y away from the camera-side baseline and Z up. Fit a centered, square-pixel, zero-distortion pinhole camera from ordered floor corners and check visible posts where available. Reject ill-conditioned intrinsics or excessive landmark residuals. Translation compensation assumes the camera has the same perspective. Split at cuts, segment changes, contacts and long gaps. A changed zoom or camera pose requires a fresh court fit. Exclude such footage from physical interpretation.

Fit at least eight observed positions over 120 ms by default, up to three seconds. Compare source pixels with projections after restoring measured offsets. Use multiple initializations and a robust loss. Report alternative solutions, convergence, drag sensitivity and RMS pixels. The default tolerances are 12 px for camera landmarks and 4 px RMS for flight. They are experimental settings.

- **Gravity** uses downward acceleration 9.81 m/s². Unknowns include depth along the first observation ray and initial velocity.
- **Drag** adds acceleration `−k |v| v` with `k = 9.81 / terminalMps²` per metre. The initial hypothesis is a terminal speed of 6.7 m/s.
- **Planar** additionally constrains X velocity to zero. Require a side view and a free fit spanning at most 20 cm laterally. This consistency check alone cannot establish bounded physical depth.
- **Net plane** estimates crossing time, X, height and three velocity components at Y = 6.70 m. Integrate both ways. Require an in-width, above-tape crossing inside the observed interval. Screen overlap alone has no crossing semantics.

Report speed magnitude in km/h at supported sample times. Attack angle is the first fitted velocity's signed angle below horizontal in degrees, positive down. Clearance in metres subtracts a parabolic tape estimate through 1.524 m at center and 1.55 m at each post. Report a fitted floor intersection only within support. Neither a projected intersection nor the final visible point establishes a real landing. A return ends the flight. Alternate fits and sensitivity are diagnostics, without calibrated probability coverage.

## Promotion criteria

Separate sessions before tuning, keep every excerpt with its original and freeze the reviewed records. Use independent same-shot references. Report every abstention by setup and view. Predeclare the following additional experimental targets before acquiring the holdout.

| Output | Independent reference and minimum test |
| --- | --- |
| Contacts | At least 100 held-out rear-view rallies and 500 contacts. Precision and recall each ≥95% within 67 ms, median absolute error ≤33 ms, exact complete counts ≥90%, p90 boundary error ≤100 ms, complete coverage ≥80%, report false events in dead time. |
| Shot classes | Two independent reviewers and adjudication, including hard negatives and at least 50 confirmed examples per reported class from at least two sessions. Require ≥90% precision and recall for smashes and report each class, unknowns and full confusion matrix. |
| Downward angle, clearance, floor position | Synchronized calibrated stereo or surveyed reference. At least 50 eligible flights per metric across at least two sessions, coverage ≥80%, p90 absolute errors ≤5°, 0.10 m and 0.30 m respectively. Require zero false claims on withheld no-crossing and return controls. |
| Speed curve | Time-aligned stereo cork centers with known exposure. At least 50 complete flights in two sessions, ≥80% coverage and p90 relative error ≤20% separately by time band. Report bias, timing and interval coverage. |
| Product speed | Follow the [paired gates](../plans/automatic-replay-measurements.md) on the 15–45 ms average, measured from the midpoint of the supported bracket. At least 50 eligible attempts across two sessions per setup, ≥80% coverage, median absolute relative error ≤10%, p90 ≤20%, absolute mean signed bias ≤5%, bounded sensitivity and zero confident results on nonempty invalid controls. |
| Fastest shot | Same compatible paired cohort. Require at least one correct clear session and one correctly unresolved session. No false confident winner, including ambiguous references. Treat overlap or ≤3% difference as unresolved. Report incomplete coverage, single shots and missed leaders separately. |

Failing or untested targets keep that output in SmartFlow. A new qualifying implementation requires a new decision with its exact measurement and evidence revisions. Never allow a development run into personal bests or leaderboard review.
