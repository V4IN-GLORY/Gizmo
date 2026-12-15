#!/usr/bin/env bash
# Greps a subagent's Luau for style rules a regex can catch. Not a substitute for reading the diff.
# The rules below are one opinionated style. Edit the two lists to match your project.
# usage: check-style.sh [files...]   (no args: every .lua/.luau changed vs HEAD)
set -uo pipefail

if [ "$#" -gt 0 ]; then
	FILES=("$@")
else
	mapfile -t FILES < <(git diff --name-only HEAD -- '*.lua' '*.luau'; git ls-files --others --exclude-standard -- '*.lua' '*.luau')
fi
[ "${#FILES[@]}" -gt 0 ] || { echo "no luau files to check"; exit 0; }

# checked on code lines only, comment lines are skipped
CODE_RULES=(
	'\b(i?pairs)\s*\(@@fixes: generalized iteration, never pairs/ipairs'
	'\btick\s*\(@@fixes: os.clock locally, workspace:GetServerTimeNow across server and client, never tick'
	'^\s*(local\s+)?function\s+[A-Za-z_][A-Za-z0-9_.]*:[A-Za-z_]+\s*\(@@how the code should read: function X.Method(self: any, ...), never the colon form'
	'(^|[^.:A-Za-z_])(wait|spawn|delay)\s*\(@@fixes: task.wait/task.spawn, never the globals'
	'coroutine\.wrap@@fixes: task.spawn instead of coroutine.wrap'
	'[=~]=\s*(true|false)\b@@fixes: plain truthiness, never compare to true/false'
	'task\.spawn\s*\(\s*[A-Za-z_][A-Za-z0-9_.:]*\s*\([^)]*\)\s*\)@@fixes: task.spawn(fn, args), never the result of calling it'
	'task\.delay\s*\(@@state: timed things are startedAt + duration checked by the owning loop, not delayed closures'
	'(while|repeat)\b.*task\.wait|^\s*task\.wait\s*\(\s*\)\s*$|task\.wait\s*\([^)]*\)\s*until@@fixes: wait on a signal or Heartbeat, never poll with task.wait'
	'SetPrimaryPartCFrame|\bBody(Velocity|Gyro|Position|AngularVelocity|Force|Thrust)\b|\.Velocity\b@@fixes: current APIs: PivotTo, LinearVelocity, AssemblyLinearVelocity'
	'\.X\s*\*\s*[A-Za-z_][A-Za-z0-9_.]*\.X\s*\+@@fixes: Vector3:Dot, not a hand-rolled dot product'
	'Instance\.new\s*\(\s*"[A-Za-z]+"\s*,@@control flow: set properties one per line, Parent last, never Instance.new(class, parent)'
	'WaitForChild\s*\([^)]*\)\s*:\s*WaitForChild@@self-documenting: no WaitForChild chains, use a require, a signal or a cached reference'
	'\bBindableEvent\b@@self-documenting: no BindableEvents for same-script communication, call the function'
	'\bgame\.[A-Z][A-Za-z]+\.[A-Z][A-Za-z0-9_]*\.[A-Z]@@self-documenting: no deep game.X.Y.Z paths, cache a reference or use a CollectionService tag'
	'(=|return)\s.*\band\b.*\bor\b@@verbose on purpose: no and/or tricks, spell it out with a named local and an if'
	'["'"'"']\s*\.\.[^.]|[^.]\.\.\s*["'"'"']@@formatting: backtick interpolation for strings with values, not ..'
	'[]A-Za-z0-9_)]\s+:\s*[A-Za-z{(]@@formatting: no space before a type annotation colon'
	'\blocal\s+(temp|tmp|data|data[0-9]+|foo|bar|stuff|thing|val|obj|res|ret|hum|char|plr|cam|inst|cfg|tbl|str|num|idx|cnt)\b@@naming: descriptive names, no placeholders or vague words like data'
	'\blocal\s+[A-Za-z]\s*[=:,]|\bfor\s+[A-Za-z]\b\s*[,=]|\bfor\s+[A-Za-z0-9_]+\s*,\s*[A-Za-z]\s+in\b@@naming: no single-letter names'
	'(^|[^.:A-Za-z_])print\s*\(@@what ships: no stray prints'
	'function\s*[A-Za-z0-9_.]*\s*\([^)]*\)\s*end\b@@comments: no empty placeholder functions'
	'^( {2,})\S@@formatting: tabs, not spaces'
)

# checked on comment lines
COMMENT_RULES=(
	'^\s*--\s*(local|if|for|while|return|end|function)\b@@comments: no commented-out code'
	'^\s*--\s*[-=#*]{4,}@@comments: no banners'
	'^\s*(--\[\[|---( |$))@@comments: no doc blocks'
)

hits=0
report() {
	local file="$1" filter="$2"
	shift 2
	for rule in "$@"; do
		local pattern="${rule%%@@*}"
		local message="${rule#*@@}"
		while IFS= read -r match; do
			echo "$file:${match%%:*}  $message"
			hits=$((hits + 1))
		done < <(grep -nE "$pattern" "$file" | grep $filter -E '^[0-9]+:\s*--')
	done
}

for file in "${FILES[@]}"; do
	[ -f "$file" ] || continue
	report "$file" -v "${CODE_RULES[@]}"
	report "$file" "" "${COMMENT_RULES[@]}"
done

echo "$hits hit(s)"
[ "$hits" -eq 0 ]
