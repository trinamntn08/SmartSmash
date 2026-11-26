---
name: smartsmash-review-change
description: Review a SmartSmash diff or branch read-only for behavior regressions, data integrity, and missing verification.
---

# Review a SmartSmash change

1. Read [repository instructions](../../../AGENTS.md), identify the intended base, and inspect the diff, including relevant untracked files. Use the task acceptance criteria for the expected behavior.
2. Trace the normal entry point and any changed failure states. Check existing records, retries, and user-visible feedback where the changed paths make them relevant.
3. Inspect existing evidence and run checks that preserve the working tree. Report reproducible findings in severity order with a file and line, the trigger, and user impact.
4. If there are zero actionable findings, report that outcome and any material gaps in verification. Keep review work read-only.
