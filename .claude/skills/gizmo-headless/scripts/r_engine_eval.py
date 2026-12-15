"""Scores one r-engine run. Prints one line: {"score", "valid", "metrics"[, "reason"]}.

python -I r_engine_eval.py [--specs specs.luau] [--r-engine PATH] -- <arguments for `r-engine run`>

The harness prints a JSON line holding "score" (and optionally "metrics"), the last one wins.
The try is invalid when a spec fails, the harness fails, any script errors, or a script used
something r-engine doesn't emulate.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys


def emit(score, valid: bool, metrics: dict, reason: str | None = None):
    line = {"score": score, "valid": valid, "metrics": metrics}
    if reason:
        line["reason"] = reason
    print(json.dumps(line))
    sys.exit(0)


def run(binary: str, arguments: list[str]) -> dict:
    process = subprocess.run([binary, "run", *arguments], capture_output=True, text=True, encoding="utf-8")
    try:
        return json.loads(process.stdout)
    except json.JSONDecodeError:
        sys.exit(f"r-engine gave no summary (exit {process.returncode}): {process.stderr[-600:]}")


def problem_with(summary: dict) -> str | None:
    if summary["status"] == "error" or summary["errors"]:
        errors = [line["message"] for line in summary["output"] if line["kind"] == "error"]
        return "; ".join(errors)[:600] or str(summary.get("failure"))
    if summary["status"] != "ok":
        return "the harness hadn't finished when --seconds ran out"
    if summary.get("unemulated"):
        return "not emulated: " + ", ".join(use["member"] for use in summary["unemulated"])
    return None


def result_line(summary: dict) -> dict | None:
    for line in reversed(summary["output"]):
        try:
            parsed = json.loads(line["message"])
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict) and "score" in parsed:
            return parsed
    return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--specs", help="harness that fails when a spec fails, run first in a server context")
    parser.add_argument("--r-engine", default=os.environ.get("R_ENGINE") or shutil.which("r-engine"))
    parser.add_argument("arguments", nargs="+")
    options = parser.parse_args()
    if not options.r_engine:
        sys.exit("r-engine not found: put it on PATH, set R_ENGINE or pass --r-engine")

    if options.specs:
        if "--rojo" not in options.arguments:
            sys.exit("--specs needs the run's arguments to have --rojo <project file>")
        project = options.arguments[options.arguments.index("--rojo") + 1]
        specs = run(options.r_engine, ["--rojo", project, "--run-context", "server", "--seconds", "60", "--harness", options.specs])
        problem = problem_with(specs)
        if problem:
            emit(None, False, {}, f"specs: {problem}")

    summary = run(options.r_engine, options.arguments)
    result = result_line(summary) or {}
    metrics = dict(result.get("metrics") or {})
    if "loopback" in summary:
        metrics["messages_to_clients"] = summary["loopback"]["toClient"]["messages"]
        metrics["replicated_writes"] = summary["loopback"]["replicated"]["writes"]
    problem = problem_with(summary)
    if problem:
        emit(None, False, metrics, problem)
    if "score" not in result:
        sys.exit("the harness printed no JSON line with a score")
    emit(result["score"], True, metrics)


if __name__ == "__main__":
    main()
