# 0001. First smash measurement contract

## Context

SmartSmash needs a comparable speed from the first part of a practice smash. The pilot uses one fixed phone and a calibrated vertical flight plane. The shuttle slows rapidly, and its cork and centre of mass can move differently while it turns after contact. [Collet's velocity study](https://doi.org/10.1088/1402-4896/ae5361)

## Options considered

- An impact or peak speed would depend heavily on resolving the instant of contact and the fastest part of the motion.
- An average over a fixed early interval gives the reviewer more usable frames and sets one window for comparisons across clips and reference sources.

## Decision

Measure the mean speed from 15 to 45 ms after racket–shuttle contact begins. Use the midpoint of the bracket from the last frame definitely before contact to the first frame showing definite contact or definite departure after that strike. Use verified capture time. Track the centre of the cork in the calibrated plane and compute the path length of the interpolated track within the window. Rank comparable, quality-checked shots within a recording. Treat overlapping or sufficiently close estimates as unresolved.

## Consequences

Use the same impact convention, time window, and tracked feature in platform adapters, shared fixtures, and paired reference comparisons. A single camera gives a flight-plane estimate under the practice setup assumptions. Preserve this qualification wherever depth is unbounded. Validate and version the provisional quality thresholds in the [implementation plan](../plans/first-measurement.md). Revisit the metric through an explicit decision if the user goal changes or the agreed window proves infeasible.
