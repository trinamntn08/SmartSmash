# SmartSmash development plan

1. Follow the [product brief](GOALS.md) and [automatic court and rally analysis plan](docs/plans/automatic-court-analysis.md). Verify one-file court detection and movement for the players on the half nearest the camera. Validate tracking and distances across supported camera placements.
2. Take upcoming algorithm work in the order set by the [algorithm and workflow improvement plan](docs/plans/algorithm-improvements.md). Its first phase builds the labeled baseline described in the [algorithm benchmark plan](docs/plans/algorithm-benchmarks.md).
3. Compare automatic results with independent annotations and the provisional video overlay reference. Validate automatic timing and flight geometry before enabling physical speed. Record decisions that affect later work using the [decision template](docs/templates/decision.md).
4. Verify each milestone through the normal recording import path. Keep the working install, run and test commands in the [README](README.md).

For work with dependent steps, use the [implementation plan template](docs/templates/implementation-plan.md). Save task plans under `docs/plans/` and link active work from [current status](docs/status.md). Update a plan as its scope, decisions, or verification change so another session can resume from it.
