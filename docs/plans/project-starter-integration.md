# Integrate Project Starter

## Outcome

A SmartSmash contributor can run a combined local check, load the Project Starter plugin for a Claude Code session, and use the bundled workflows and document tools from a fresh clone.

## Scope and acceptance criteria

- Start from SmartSmash `main` and use its existing assistant rules, roles, and app commands.
- Run `python tools/project.py check` from an installed SmartSmash checkout. It must return a failure if a Git or npm check fails.
- Run `python tools/project.py setup-documents` and process one fixture per bundled format. Keep the environment and generated fixtures out of Git.
- Keep the bundled plugin manifest, hook and skills valid and link the supported entry points from the README.

## Steps and dependencies

1. Import the tracked integration and tools from `templateProject` at `615f7ff` with the included licenses and notices.
2. Connect the check command and setup skill to SmartSmash. Document the optional tools and ignore the isolated environment.
3. Check Git, plugin structure, document scripts and the Python setup before merging.

## Verification

- `npm ci` and `python tools/project.py check` passed on Windows with Node 24 and Python 3.13. Type checking and all 144 unit tests passed. In a separate scratch repository, the check returned exit code 1 for both staged trailing whitespace and a failing npm test.
- `python tools/project.py setup-documents` and `.project-tools/Scripts/python.exe -m pip check` passed. Generated fixtures exercised Word run merging and validation, PDF form extraction and filling, PowerPoint slide duplication, text extraction, validation and theming, and Excel formula round-tripping.
- LibreOffice and Poppler were unavailable. The Excel helper reported the missing `soffice` executable and preserved the workbook. Office rendering, PDF rasterization, and formula recalculation remain outside the verified scenarios.
- `claude plugin validate ./integrations/project-starter` discovered all six skills and the `PostToolUse` hook. Validation ran without signing in to Claude Code and passed with metadata warnings.

## Handoff

The source is `templateProject` at `615f7ff`. The `chore/project-starter-integration` branch starts from SmartSmash `main` at `64f7add`. See [local setup](../local-setup.md) for the entry points and prerequisites.
