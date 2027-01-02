# Local workflows and document tools

These optional tools ship with SmartSmash. Run commands from the repository root with Python 3.10 or later. On systems where the command is `python3`, substitute it for `python`.

## Verify a change

Install the [app prerequisites](../DEVELOPMENT.md#development) and run `npm ci` to prepare the pinned Sandbox module. Repeat dependency installation when the npm lockfile changes. If you only change the Sandbox pin, run `npm run sandbox:prepare`.

While editing, run the affected tests with the existing install. For example, run the flow engine unit tests with `npx vitest run tests/unit/flow-engine.test.ts`. For browser work, generate the synthetic recordings once with `npm run fixture:browser`, then use `npm run test:smoke` or run a single spec with `npx playwright test tests/e2e/media.spec.ts --workers=1`. Regenerate the recordings after changing their generator, fixture definition, or FFmpeg tools.

Use a checkout outside directories named `.worktrees` or `.tmp` for browser runs. The Vite dev server excludes those paths.

Before handing off a change, run the combined local check.

```sh
python tools/project.py check
```

The command checks working-tree and staged Git diffs for whitespace errors, runs the TypeScript compiler, and runs SmartSmash’s unit tests. Use the checks listed in [AGENTS.md](../AGENTS.md#commands) for changes that require Chrome, a production build, or public reference validation.

GitHub runs the source checks alongside [product checks](../.github/workflows/product-checks.yml). Docs and agent-only updates use source checks. Product updates run type and unit tests, with Chrome smoke tests for typical browser changes. Changes with broad browser impact, manual runs, nightly runs, and published releases get a production build and the full Chrome suite.

To run the check on a schedule, point Windows Task Scheduler or cron at the absolute paths to Python and `tools/project.py`, with `check` as the script argument. The script runs from the Git root. Verify the command manually first, and make sure the scheduled environment can find Git and npm.

## Use Project Starter in an assistant session

Start Claude Code from the repository root with the bundled plugin enabled for the session.

```sh
claude --plugin-dir ./integrations/project-starter
```

Use `/project-starter:setup onboard` to get oriented, or replace `onboard` with `verify`, `handoff`, or `integrations`. Use `/project-starter:work-brief` to draft a brief from local inputs. The plugin checks Git whitespace after `Edit` or `Write`. Start a new session without `--plugin-dir` to unload it.

In Codex or Antigravity, ask the assistant to read the relevant local skill. [Setup workflow](../integrations/project-starter/skills/setup/SKILL.md) · [Work brief](../integrations/project-starter/skills/work-brief/SKILL.md)

## Set up the document tools

```sh
python tools/project.py setup-documents
```

This installs Python packages into the ignored `.project-tools/` environment. Run document scripts with `.project-tools/Scripts/python.exe -X utf8` on Windows or `.project-tools/bin/python` on macOS and Linux. The UTF-8 flag allows the validators to print symbols when Windows redirects their output. Resolve script paths from the skill directory.

| Format | Local skill |
| --- | --- |
| Word | [DOCX skill](../integrations/project-starter/skills/docx/SKILL.md) |
| PDF | [PDF skill](../integrations/project-starter/skills/pdf/SKILL.md) |
| PowerPoint | [PPTX skill](../integrations/project-starter/skills/pptx/SKILL.md) |
| Excel | [XLSX skill](../integrations/project-starter/skills/xlsx/SKILL.md) |

Rendering Office files and recalculating spreadsheets require LibreOffice (`soffice`). PDF rasterization requires Poppler. OCR examples may also need Tesseract and `pytesseract`. The skills list any other workflow-specific dependencies. Keep optional JavaScript packages such as `docx` and `pptxgenjs` in a scratch directory with the script you are writing. The bundled PowerPoint theme helper accepts `NODE_PATH` pointing to that directory’s `node_modules` so it can resolve `pptxgenjs` and JSZip.

Project Starter came from `templateProject` at `615f7ffa7aa48e6ca2e570be045d13ff0dfe2cc8`. Its document skills include their licenses and third-party notices. [Third-party notices](../integrations/project-starter/THIRD_PARTY_NOTICES.md)
