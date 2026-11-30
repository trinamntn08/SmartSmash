# Organize recording analysis by responsibility

## Context

Court detection and near-side player tracking run over a recording. The manual rally reviewer calculates metrics from marked contacts and player positions within a selected time range. The original `src/rally/` directory held all three responsibilities.

## Decision

Use `src/analysis/court/` for detecting the active court and calibrating its floor, `src/analysis/players/` for per-frame player detection, track assembly and movement, and `src/analysis/rally/` for rally metrics and reference annotations. Keep each browser worker with its analysis entry point. Share court calibration and player movement between the automatic workflow and the manual rally reviewer.

## Consequences

Future rally boundary and contact logic can use recording-wide observations from court and player analysis. Review components continue to own session state and playback coordination. [Architecture](../architecture.md) · [Algorithm contracts](../algorithms.md)
