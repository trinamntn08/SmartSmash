"""Run SmartSmash's local checks or install the optional document tools."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import venv


ROOT = Path(__file__).resolve().parents[1]
TOOLS_ENV = ROOT / ".project-tools"


def run(*command: str) -> int:
    try:
        return subprocess.run(command, cwd=ROOT, check=False).returncode
    except FileNotFoundError:
        print(f"Required executable not found: {command[0]}", file=sys.stderr)
        return 1


def check() -> int:
    npm = "npm.cmd" if os.name == "nt" else "npm"
    commands = (
        ("git", "diff", "--check"),
        ("git", "diff", "--cached", "--check"),
        (npm, "run", "typecheck"),
        (npm, "run", "test:unit"),
    )
    results = [run(*command) for command in commands]
    return 1 if any(results) else 0


def setup_documents() -> int:
    bin_dir = "Scripts" if os.name == "nt" else "bin"
    executable = "python.exe" if os.name == "nt" else "python"
    python = TOOLS_ENV / bin_dir / executable
    if not python.is_file():
        venv.create(TOOLS_ENV, with_pip=True)

    result = run(str(python), "-m", "pip", "install", "-r", "tools/requirements-documents.txt")
    if result == 0:
        print(f"Document tools Python: {python}")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "setup-documents"))
    arguments = parser.parse_args()
    return check() if arguments.command == "check" else setup_documents()


if __name__ == "__main__":
    raise SystemExit(main())
