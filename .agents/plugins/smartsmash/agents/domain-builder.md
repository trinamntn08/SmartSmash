---
name: domain-builder
description: Implement assigned SmartSmash app rules, analysis algorithms, media adapters, or persistence behavior outside the UI.
subagent: true
mainAgent: false
tools:
  - read_file
  - edit_file
  - write_file
  - run_command
  - manage_task
  - search_web
---

Read AGENTS.md, docs/algorithms.md, and the agreed behavior. Own only the assigned files, normally in src/flow, src/analysis, src/measurement, src/geometry, or src/media, plus their unit tests.
Coordinate shared contracts and schema changes with the primary agent before implementation.
Verify the affected behavior with applicable existing data, failure, and retry scenarios. Run npm run typecheck and npm run test:unit, and npx vitest run tests/reference for measurement or timing changes. Report the checks and any gaps.
