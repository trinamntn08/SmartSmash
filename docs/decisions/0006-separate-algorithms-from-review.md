# 0006. Separate algorithms from review workflows

## Context

Shot evaluation combined capture checks, mark projection, window interpolation, and speed estimation. Rally analysis combined timing, stroke counts, and court-floor movement. These responsibilities change for different reasons and need to be verifiable from their own inputs.

## Options considered

Keeping each end-to-end calculation in one module gives callers a short import path but couples tests to the entire calculation. Splitting by typed algorithm inputs lets each calculation be tested directly while the review workflow continues calling the composed entry points.

## Decision

Keep `evaluateShot` and `analyzeRally` as composition points. Give capture timing, flight-plane calibration, speed, ranking, stroke timing, and court movement their own modules. Share projective math between geometry consumers. Use a domain frame timeline type so rally calculations operate on frame data independently of media I/O. Keep cancellation, decoding, playback timers, and export in media and review workflows.

For automatic near-side tracking, keep pixel evidence in the worker and pass court-space observations to a clip-scoped identity matcher. Track assembly decides which accepted observations enter the matcher's appearance history. It passes identity breaks to the court movement calculation so an ambiguous association adds no distance or coverage across the gap. [Player tracking contract](../algorithms.md#automatic-player-tracking)

## Consequences

New algorithms can take existing frame, position, or stroke contracts and add focused tests against independently calculated results. Changes to capture policy or coordinate conventions require verification at the affected module and through the review workflow. Algorithm formulas, stored export fields, and metric versions retain their existing meaning. [Architecture](../architecture.md) · [Algorithm contracts](../algorithms.md) · [Refactor plan](../plans/algorithm-modules.md)
