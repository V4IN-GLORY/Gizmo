import type { Tool } from "@modelcontextprotocol/sdk/types.js";

const strings = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 32 };
const properties = {
	root: { type: "string" },
	roots: strings,
	scope: { type: "string", enum: ["descendants", "children", "self"] },
	class: { type: "string" },
	exclude: strings,
	fields: strings,
	count: { type: "boolean" },
};

export function queryTool(name: string): Tool {
	return {
		name,
		description: "Prefer for Edit reads. Dotted root or roots, scope defaults to descendants. Filter by class (IsA), exclude subtrees by path. Return fields (properties, path, lines) for up to 60 matches plus total, or count:true for totals by class.",
		inputSchema: { type: "object", properties, additionalProperties: false },
		annotations: { readOnlyHint: true },
		_meta: { "anthropic/alwaysLoad": true },
	};
}

function literal(value: unknown): string {
	if (typeof value !== "string" || !value || value.length > 512 || /[\x00-\x1f]/.test(value))
		throw new Error("Expected a nonempty single-line string up to 512 characters.");
	return JSON.stringify(value);
}

function list(value: unknown): string {
	if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Expected 1–32 strings.");
	return "{" + value.map(literal).join(",") + "}";
}

export function queryCode(args: Record<string, unknown>): string {
	for (const key of Object.keys(args)) {
		if (!Object.hasOwn(properties, key)) throw new Error("Unknown query field: " + key);
	}
	if (args.root !== undefined && args.roots !== undefined) throw new Error("Use root or roots.");
	if (args.count !== undefined && typeof args.count !== "boolean") throw new Error("count must be boolean.");
	if (args.count && args.fields !== undefined) throw new Error("Use count or fields.");
	const scope = args.scope === undefined ? "descendants" : args.scope;
	if (scope !== "descendants" && scope !== "children" && scope !== "self") throw new Error("Invalid scope.");
	const roots = args.roots === undefined ? [args.root === undefined ? "game" : args.root] : args.roots;
	const source = scope === "self" ? "{root}" : scope === "children" ? "root:GetChildren()" : "root:GetDescendants()";
	const filter = args.class === undefined ? "" : `if not instance:IsA(${literal(args.class)}) then continue end`;
	const excluded = args.exclude === undefined ? "{}" : list(args.exclude);
	const fields = list(args.fields === undefined ? ["path", "ClassName"] : args.fields);
	return `
local function resolve(path: string): Instance
	local instance: Instance = game
	local parts: { string } = string.split(path, ".")
	for index: number, part: string in parts do
		if index == 1 and part == "game" then continue end
		local child: Instance? = instance:FindFirstChild(part)
		if not child then error("Missing path: " .. path) end
		instance = child
	end
	return instance
end

local excluded: { Instance } = {}
for _, path: string in ${excluded} do
	table.insert(excluded, resolve(path))
end
local function isExcluded(instance: Instance): boolean
	for _, ancestor: Instance in excluded do
		if instance == ancestor or instance:IsDescendantOf(ancestor) then return true end
	end
	return false
end

local seen: { [Instance]: boolean } = {}
local selected: { Instance } = {}
local counts: { [string]: number } = {}
local total: number = 0
for _, path: string in ${list(roots)} do
	local root: Instance = resolve(path)
	for _, instance: Instance in ${source} do
		${filter}
		if seen[instance] or isExcluded(instance) then continue end
		seen[instance] = true
		total += 1
		${args.count ? `local className: string = instance.ClassName
		counts[className] = (counts[className] or 0) + 1` : "if total <= 60 then table.insert(selected, instance) end"}
	end
end
${args.count ? "return {total = total, counts = counts}" : `return {total = total, rows = gizmo.Rows(selected, ${fields})}`}
`;
}
