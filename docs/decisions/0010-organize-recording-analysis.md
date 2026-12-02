# 0010. Organize recording analysis by responsibility

## Context

Court detection and near-side player tracking run over a recording. The manual rally reviewer calculates metrics from marked contacts and player positions within a selected time range. The original `src/rally/` directory held all three responsibilities.

## Decision

Use `src/analysis/court/` for active-court detection, frame alignment and floor calibration. Use `src/analysis/players/` for per-frame player detection, identity matching, track assembly and movement. Use `src/analysis/rally/` for active play, shuttle and contact evidence, replay measurements, and manual rally annotations. Keep each browser worker with its analysis entry point. Share court calibration and player movement between the automatic workflow and the manual rally reviewer.

## Consequences

Future rally boundary and contact logic can use recording-wide observations from court and player analysis. Review components continue to own session state and playback coordination. [Architecture](../architecture.md) · [Algorithm contracts](../algorithms.md)
