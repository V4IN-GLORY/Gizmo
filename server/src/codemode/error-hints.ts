interface ErrorHint {
	pattern: RegExp;
	hint: string;
}

// Luau patterns are anchored to the "error:" line because unrelated Studio output shares the same text.
const ERROR_HINTS: readonly ErrorHint[] = [
	{
		pattern: /^error: the snippet was still running after/m,
		hint: "Something it waits on never happened. Event:Wait() hangs if the event already fired, e.g. the player joins before your code runs: use Players:GetPlayers()[1] or Players.PlayerAdded:Wait(). If it just needs longer, pass timeoutSeconds (max 60).",
	},
	{
		pattern: /^error: waitUntil timed out/m,
		hint: "The waitUntil body never returned a truthy value. Check that it uses `return`, or pass timeoutSeconds (max 60).",
	},
	{
		pattern: /^error: waitUntil: Requested module experienced an error/m,
		hint: "waitUntil didn't compile. It is a Luau body, so it must start with `return`, e.g. `return #game.Players:GetPlayers() > 0`.",
	},
	{
		pattern: /^error: Requested module experienced an error/m,
		hint: "The Luau didn't compile. The syntax error is in the [error] line of the output.",
	},
	{
		pattern: /^error: .*(invalid argument #2 to 'insert'|wrong number of arguments to 'insert')/m,
		hint: "A call that returns several values, such as gsub, passes them all to table.insert. Wrap it in parentheses: table.insert(list, (call())).",
	},
	{
		pattern: /^ReferenceError: '?(game|workspace|task|script|Instance|Enum|Vector3|CFrame)'? is not defined/,
		hint: "That is Luau, and `code` is JS. Put it in the `luau` param and run it with gizmo.run_luau({code: luau}).",
	},
	{
		pattern: /^ReferenceError: '?setInterval'? is not defined/,
		hint: "Use a loop with `await new Promise(r => setTimeout(r, ms))`.",
	},
	{
		pattern: /^ReferenceError: '?(require|process|Buffer|fetch|fs)'? is not defined/,
		hint: "The sandbox has no Node, file or network APIs, only plain JS, console, setTimeout and gizmo.*.",
	},
];

/** Puts the fix ahead of the error so output caps can't clip it. Safe to apply twice. */
export function withErrorHint(message: string): string {
	const match = ERROR_HINTS.find(({ pattern }) => pattern.test(message));
	if (!match || message.includes(match.hint)) return message;
	return `hint: ${match.hint}\n\n${message}`;
}
