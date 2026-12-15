"""Autoresearch evaluator over headless-rbx. Prints one line: {"score", "valid", "metrics"[, "reason"]}.

python -I hrbx_eval.py --place PLACE --bench BENCH [--specs] [--repeats N] [--hrbx PATH]

BENCH is either a *.playtest.luau (run with `hrbx playtest`, its last stdout line that is a JSON
object with "score" is the result) or any other .luau chunk (run with `hrbx exec` as command-bar
code; it returns {score = n, metrics = {...}} or {valid = false, reason = "..."}).
--specs runs `hrbx test PLACE` first and fails the try when a spec fails.
Score is the median over --repeats runs; metrics come from the median run.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import statistics
import subprocess
import sys


def find_hrbx(explicit: str | None) -> str:
    candidate = explicit or os.environ.get("HRBX") or shutil.which("hrbx")
    if not candidate:
        sys.exit("hrbx not found: pass --hrbx, set HRBX, or put hrbx on PATH")
    return candidate


def emit(score, valid: bool, metrics: dict, reason: str | None = None):
    line = {"score": score, "valid": valid, "metrics": metrics}
    if reason:
        line["reason"] = reason
    print(json.dumps(line))
    sys.exit(0)


def last_result_line(stdout: str) -> dict | None:
    for line in reversed(stdout.strip().splitlines()):
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if "score" in parsed or "valid" in parsed:
            return parsed
    return None


def run_bench_once(hrbx: str, place: str, bench: str, timeout: float) -> dict:
    if bench.endswith(".playtest.luau"):
        proc = subprocess.run([hrbx, "playtest", bench, "--place", place], capture_output=True, text=True, timeout=timeout)
        result = last_result_line(proc.stdout)
        if result is None:
            raise RuntimeError(f"playtest printed no result line (exit {proc.returncode}): {(proc.stdout + proc.stderr)[-600:]}")
        if proc.returncode != 0:
            result = {**result, "valid": False, "reason": result.get("reason") or "a playtest check failed"}
        return result
    with open(bench, encoding="utf-8") as bench_file:
        code = bench_file.read()
    proc = subprocess.run([hrbx, "exec", place, f"--code={code}"], capture_output=True, text=True, timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"hrbx exec failed (exit {proc.returncode}): {(proc.stdout + proc.stderr)[-600:]}")
    returned = json.loads(proc.stdout)
    if not returned or not isinstance(returned[0], dict):
        raise RuntimeError(f"bench must return a table, got {proc.stdout[:200]}")
    return returned[0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--place", required=True)
    parser.add_argument("--bench", required=True)
    parser.add_argument("--specs", action="store_true")
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--timeout", type=float, default=300)
    parser.add_argument("--hrbx")
    args = parser.parse_args()
    hrbx = find_hrbx(args.hrbx)

    if args.specs:
        spec_proc = subprocess.run([hrbx, "test", args.place, "--reporter", "json"], capture_output=True, text=True, timeout=args.timeout)
        if spec_proc.returncode != 0:
            try:
                failed_names = [test["name"] for test in json.loads(spec_proc.stdout)["tests"] if test["status"] == "failed"]
                reason = "specs failed: " + "; ".join(failed_names)
            except (json.JSONDecodeError, KeyError, TypeError):
                reason = f"specs failed: {(spec_proc.stdout + spec_proc.stderr)[-400:]}"
            emit(None, False, {}, reason)

    runs = []
    for _ in range(max(1, args.repeats)):
        try:
            result = run_bench_once(hrbx, args.place, args.bench, args.timeout)
        except (RuntimeError, subprocess.TimeoutExpired, json.JSONDecodeError) as problem:
            print(str(problem), file=sys.stderr)
            sys.exit(1)
        if result.get("valid") is False:
            emit(None, False, result.get("metrics") or {}, result.get("reason") or "bench marked the run invalid")
        runs.append(result)

    runs.sort(key=lambda run: run["score"])
    median_run = runs[len(runs) // 2]
    metrics = dict(median_run.get("metrics") or {})
    if len(runs) > 1:
        metrics["score_spread"] = statistics.pstdev(run["score"] for run in runs)
    emit(statistics.median(run["score"] for run in runs), True, metrics)


if __name__ == "__main__":
    main()
