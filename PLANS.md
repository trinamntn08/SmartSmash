# SmartSmash development plan

1. Follow the [product brief](GOALS.md) and [automatic court and rally analysis plan](docs/plans/automatic-court-analysis.md). Build and verify one-file court detection before adding player tracks and rally events.
2. Compare automatic results with independent annotations and the provisional video overlay reference. Validate automatic timing and flight geometry before enabling physical speed. Record decisions that affect later work using the [decision template](docs/templates/decision.md).
3. Verify each milestone through the normal recording import path. Keep the working install, run and test commands in the [README](README.md).

For work with dependent steps, use the [implementation plan template](docs/templates/implementation-plan.md). Save task plans under `docs/plans/` and link active work from [current status](docs/status.md). Update a plan as its scope, decisions, or verification change so another session can resume from it.
