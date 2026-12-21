interface ErrorHint {
	pattern: RegExp;
	hint: string;
}

export interface ErrorHintContext {
	code?: string;
	tools?: readonly string[];
	toolName?: string;
}

const BUILTIN_GIZMO_METHODS = ["status", "help", "out", "places", "place"] as const;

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
		pattern: /^ReferenceError: '?(game|workspace|task|script|Instance|Enum|Vector3|Vector2|CFrame|UDim2|UDim|Color3|BrickColor|TweenInfo|RaycastParams|Players|ReplicatedStorage|ServerScriptService|ServerStorage|StarterGui|StarterPlayer|Lighting|RunService|TweenService|print|warn|pcall|ipairs|pairs|typeof)'? is not defined/,
		hint: "That is Luau, and `code` is JS. Put Luau in the `luau` param (omit `code` to run it directly, or call `return await gizmo.run_luau({ code: luau })`).",
	},
	{
		pattern: /^ReferenceError: '?luau'? is not defined/,
		hint: "`luau` is only defined when you pass the `luau` parameter to `execute`. Pass your Luau source in `luau` (string or { name: source }).",
	},
	{
		pattern: /^ReferenceError: '?setInterval'? is not defined/,
		hint: "Use a loop with `await new Promise(r => setTimeout(r, ms))`.",
	},
	{
		pattern: /^ReferenceError: '?(require|process|Buffer|fetch|fs|module|exports|__dirname|__filename)'? is not defined/,
		hint: "The sandbox has no Node, file or network APIs, only plain JS, console, setTimeout and gizmo.*.",
	},
	{
		pattern: /^Code execution timed out after /,
		hint: "The JS script hit its timeout (possible infinite loop or hanging promise). Break large work into smaller calls, or check for an Event:Wait() / waitUntil that never resolves.",
	},
];

const LUAU_SYNTAX_RE = /\b(?:local\s+\w+|elseif\b|then\b|end\b)|--\[\[|\bfor\s+\w+(?:\s*,\s*\w+)?\s+in\b/;
const MODULE_SYNTAX_RE = /(?:^|\n)\s*(?:import|export)\s+/;
const UNAWAITED_GIZMO_RE = /(?<!await\s)(?<!return\s)\bgizmo\.(?!place\b|places\b)\w+\s*\(/;
const PARAM_ERROR_RE = /missing required|invalid param|must be a|unknown action|expected .* got/i;

/** Normalizes a tool name by stripping underscores and lowercasing so `runLuau` matches `run_luau`. */
export function findClosestToolName(name: string, available: readonly string[]): string | undefined {
	const needle = name.replace(/_/g, "").toLowerCase();
	if (!needle) return undefined;
	return available.find((candidate) => candidate.replace(/_/g, "").toLowerCase() === needle);
}

function dynamicHint(message: string, ctx?: ErrorHintContext): string | undefined {
	const refMatch = message.match(/^ReferenceError: '?(\w+)'? is not defined/);
	if (refMatch) {
		const ident = refMatch[1]!;
		const candidates = [...BUILTIN_GIZMO_METHODS, ...(ctx?.tools ?? [])];
		const matched = findClosestToolName(ident, candidates);
		if (matched) {
			return `Tools live on \`gizmo\`: call \`await gizmo.${matched}(...)\` instead of \`${ident}(...)\`.`;
		}
	}

	if (message.startsWith("SyntaxError:")) {
		const code = ctx?.code ?? "";
		if (MODULE_SYNTAX_RE.test(code) || /'(import|export)'/.test(message)) {
			return "`code` runs inside an async function body, not an ES module. Don't use `import` or `export`; call `await gizmo.<tool>(...)` directly and `return` your result.";
		}
		if (LUAU_SYNTAX_RE.test(code)) {
			return "That looks like Luau, but `code` is JavaScript. Put Luau in the `luau` parameter (omit `code` to run it directly, or call `return await gizmo.run_luau({ code: luau })`).";
		}
		if (code.includes("JSON.parse(") && /unexpected (token|character)/i.test(message)) {
			return "Every `gizmo.*` call already parses JSON into `res.data` (and plain text into `res.text`). Don't call `JSON.parse` on the result object.";
		}
	}

	if (message.startsWith("TypeError: cannot read property") && ctx?.code) {
		if (!ctx.code.includes("Promise.all") && UNAWAITED_GIZMO_RE.test(ctx.code)) {
			return "Every `gizmo.*` call is async and returns a Promise (`{ data, text, images }`). Make sure to `await` it, e.g. `const res = await gizmo.run_luau({ code: luau }); return res.data;`.";
		}
	}

	if (ctx?.toolName && PARAM_ERROR_RE.test(message)) {
		return `Call \`await gizmo.help("${ctx.toolName}")\` to check its exact parameter names and types.`;
	}

	return undefined;
}

/** Puts the fix ahead of the error so output caps can't clip it. Safe to apply twice. */
export function withErrorHint(message: string, ctx?: ErrorHintContext): string {
	if (message.startsWith("hint: ")) return message;
	const match = ERROR_HINTS.find(({ pattern }) => pattern.test(message));
	const hint = match?.hint ?? dynamicHint(message, ctx);
	if (!hint || message.includes(hint)) return message;
	return `hint: ${hint}\n\n${message}`;
}
