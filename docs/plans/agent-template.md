# Adopt the shared agent template

## Outcome and scope

Replace the dependency on a second application's checkout with a pinned snapshot of `agents-config-template`. Contributors can check all three clients offline. Preserve SmartSmash's skill prefix, recording and analysis examples, project rules, Android signing exclusions, permissions and Git workflow.

## Steps and dependencies

The template builder owns the release tooling and tests. The primary agent integrates the reviewed release on `chore/adopt-agent-template` from `be7b873`, renames the restricted tester profiles and updates local examples, setup guides and CI. A separate read-only reviewer checks the final diff. Application behavior is outside this change.

## Verification and handoff

The [lock](../agents/template.lock.toml) pins release 1.0.0. Comparing the project to the private source reported no differences and a second application wrote nothing. The local profile, permissions, manifest and root rules outside the shared section matched the baseline. Both testing journeys remain in [project instructions](../agents/project.md).

On Windows with Python 3.13, the [setup checks](../agents/workflow.md#maintain-this-setup), offline release verification and all 98 tooling tests passed. The source checks job needs only this checkout. Repeat the [update procedure](../../tools/agent_config/README.md#compare-and-update-projects) for the next release.
