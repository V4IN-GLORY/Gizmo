# Scored search loops

For optimization that takes many tries: change the code, score it, keep it if it's better, repeat.
Any loop or agent can drive it. `scripts/r_engine_eval.py` (Python 3.8+) turns one run into one line:

```
{"score": 612.06, "valid": true, "metrics": {"n": 20000}}
```

```bash
python -I <path-to-this-skill>/scripts/r_engine_eval.py --specs specs.luau -- \
  --rojo default.project.json --run-context server --seconds 1 --harness score.luau
```

Everything after `--` goes to `r-engine run`. The harness prints the score itself:

```lua
return function(Context)
	local workBefore: number = Context.WorkSeconds()
	-- the work being scored
	local workMicroseconds: number = (Context.WorkSeconds() - workBefore) * 1e6
	print(`\{"score": {workMicroseconds}}`)
end
```

A try is invalid when a spec fails, the harness fails, any script errors, or the run used something
r-engine doesn't emulate. `reason` says which. Loopback runs also get `messages_to_clients` and
`replicated_writes` in `metrics`.

## Rules for a fair loop

1. Keep a frozen copy of the original function and compare results on every case before scoring, so a
   faster wrong answer never counts.
2. The loop may only edit the code being improved. The frozen copy, harness and specs are off limits.
3. Fix the random seed so every try sees the same cases.
4. Confirm the winner in Studio with gizmo-optimization before applying it.

`Context.WorkSeconds()` gives the same number every run, so one run per try is enough. It's a model
of a client's cost. A big drop from doing less work (fewer passes, no sort) should carry over. Small
differences between two engine calls may not.

## What to score

| Goal | Score | Also require |
|---|---|---|
| Faster pure-Luau function | work per call | same results as the frozen copy |
| Less network traffic | remote calls and replicated writes over a fixed round | the client still sees the right state |
| Memory leak | threads and connections left after players leave (`Context.Census`) | every player fully left |
| Exploit hardening | attacks rejected | normal play still works |
| Bug list | failing repros | all specs pass |
