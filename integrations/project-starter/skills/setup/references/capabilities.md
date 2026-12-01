# Local capabilities

Use the paths below relative to the repository root. [Local setup](../../../../../docs/local-setup.md) covers prerequisites and commands.

| When you need | Use |
| --- | --- |
| Start work on SmartSmash | Read `AGENTS.md` and `docs/status.md`. Use `PROMPTS.md` to capture the goal and acceptance check. |
| Verify a change | Use `verify` in the setup workflow, or run `python tools/project.py check` from the terminal. The plugin's hook also checks edits for whitespace errors. |
| Work with a file | Read the matching `SKILL.md` under `integrations/project-starter/skills/` for Word, PDF, PowerPoint, or Excel. Use the document tools environment for Python work. |
| Prepare a team brief | Use `integrations/project-starter/skills/work-brief/SKILL.md` with the intended audience and local inputs. |
| Run recurring checks | Define the exact local command, input, output, and pass condition. Run it manually, then use Task Scheduler or cron if a recurring run is needed. |
