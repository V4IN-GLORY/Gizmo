import type { Tool } from "@modelcontextprotocol/sdk/types.js";

type JsonSchema = Record<string, unknown>;

const OMITTED_COMPACT_PARAMS = new Set(["retryKey", "ifRevision"]);
const MAX_SUMMARY_CHARS = 56;
const MAX_ENUM_INLINE = 8;

export interface ParsedToolCatalog {
	places: string[];
	baseTools: Tool[];
}

/** Splits place-prefixed names (`PlaceA__run_luau`) into unique places and deduplicated base tools. */
export function parseCatalog(tools: Tool[]): ParsedToolCatalog {
	const places: string[] = [];
	const seenPlaces = new Set<string>();
	const baseByName = new Map<string, Tool>();

	for (const tool of tools) {
		if (tool.name === "gizmo_status") continue;
		const sep = tool.name.indexOf("__");
		if (sep > 0) {
			const place = tool.name.slice(0, sep);
			const baseName = tool.name.slice(sep + 2);
			if (!seenPlaces.has(place)) {
				seenPlaces.add(place);
				places.push(place);
			}
			if (!baseByName.has(baseName)) {
				baseByName.set(baseName, { ...tool, name: baseName });
			}
		} else if (!baseByName.has(tool.name)) {
			baseByName.set(tool.name, tool);
		}
	}

	places.sort();
	const baseTools = [...baseByName.values()].sort((a, b) => a.name.localeCompare(b.name));
	return { places, baseTools };
}

function renderType(schema: unknown, depth: number, compact = false): string {
	if (!schema || typeof schema !== "object") return "any";
	const s = schema as JsonSchema;

	if (Array.isArray(s.enum) && s.enum.length > 0) {
		if (compact && s.enum.length === 3 && s.enum.includes("plugin") && s.enum.includes("server") && s.enum.includes("client")) {
			return "Ctx";
		}
		if (s.enum.length <= MAX_ENUM_INLINE) {
			return s.enum.map((v) => JSON.stringify(v)).join("|");
		}
		return `${s.enum.slice(0, 5).map((v) => JSON.stringify(v)).join("|")}|string`;
	}

	if (Array.isArray(s.oneOf) || Array.isArray(s.anyOf)) {
		const variants = (s.oneOf ?? s.anyOf) as unknown[];
		return variants.map((v) => renderType(v, depth + 1, compact)).join("|");
	}

	const type = s.type;
	if (Array.isArray(type)) {
		return type.map((t) => (t === "integer" ? "number" : String(t))).join("|");
	}

	switch (type) {
		case "string":
			return "string";
		case "number":
		case "integer":
			return "number";
		case "boolean":
			return "boolean";
		case "null":
			return "null";
		case "array": {
			const itemType = renderType(s.items, depth + 1, compact);
			return itemType.includes("|") ? `(${itemType})[]` : `${itemType}[]`;
		}
		case "object": {
			const props = s.properties as Record<string, unknown> | undefined;
			if (!props || typeof props !== "object" || depth >= 1) {
				if (s.additionalProperties && typeof s.additionalProperties === "object") {
					return `Record<string,${renderType(s.additionalProperties, depth + 1, compact)}>`;
				}
				return compact ? "Obj" : "Record<string, any>";
			}
			const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
			const fields = Object.entries(props)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([key, val]) => {
					const opt = required.has(key) ? "" : "?";
					return `${key}${opt}:${renderType(val, depth + 1, compact)}`;
				});
			return fields.length > 0 ? `{${fields.join(";")}}` : compact ? "Obj" : "Record<string, any>";
		}
		default:
			return "any";
	}
}

function firstSentence(text: string | undefined): string {
	if (!text) return "";
	const clean = text.replace(/\s+/g, " ").trim();
	const dot = clean.search(/\.(\s|$)/);
	const sentence = dot > 0 ? clean.slice(0, dot + 1) : clean;
	return sentence.length > MAX_SUMMARY_CHARS ? `${sentence.slice(0, MAX_SUMMARY_CHARS - 1)}…` : sentence;
}

function compactArgsSignature(schema: Tool["inputSchema"]): { params: string; optional: boolean } {
	const props = (schema?.properties ?? {}) as Record<string, unknown>;
	const required = new Set(Array.isArray(schema?.required) ? (schema.required as string[]) : []);
	const entries = Object.entries(props)
		.filter(([key]) => !OMITTED_COMPACT_PARAMS.has(key))
		.sort(([a], [b]) => a.localeCompare(b));
	if (entries.length === 0) return { params: "", optional: true };

	const fields = entries.map(([key, val]) => {
		const opt = required.has(key) ? "" : "?";
		return `${key}${opt}:${renderType(val, 1, true)}`;
	});
	const hasRequired = entries.some(([key]) => required.has(key));
	return { params: `{${fields.join(";")}}`, optional: !hasRequired };
}

const CORE_INLINE_TOOLS = new Set(["run_luau", "query", "playtest", "define", "libs", "capture_view"]);
const INLINE_SUMMARIES: Record<string, string> = {
	playtest: 'action:"run" starts playtest, runs server then client Luau, returns server+client logs, stops',
	define: "persist Luau module(s) as gizmo.lib.<Name> ({name,source} or {libs:{A:src,B:src}})",
	libs: "list persisted gizmo.lib modules for this place",
	run_luau: "run Luau; gizmo.Make(cls,props,parent), gizmo.lib.<Name>, gizmo.state, gizmo.Scene.Lint(root)",
	capture_view: "hi-res JPEG contact sheet (max 6 preset angles OR custom cameras:[{name,pos,lookAt,fov?}], maxSide<=8000)",
};
const SHORT_HELP_MAX_CHARS = 800;

/**
 * Tiered progressive disclosure declaration embedded in `execute`'s description:
 * - Full compact signatures for core tools (run_luau, query, playtest, status) so 90%+ of tasks run on Turn 1.
 * - 1-line name index for specialized tools (call `search({tool})` for full params on demand).
 */
export function buildCompactDeclaration(tools: Tool[]): string {
	const { places, baseTools } = parseCatalog(tools);
	const core: Tool[] = [];
	const specialized: Tool[] = [];
	for (const tool of baseTools) {
		if (CORE_INLINE_TOOLS.has(tool.name) || baseTools.length <= 5) core.push(tool);
		else specialized.push(tool);
	}

	const lines: string[] = [];
	lines.push('type Ctx="plugin"|"server"|"client"; type Res={text?:string;data?:any;images?:{index:number;mimeType:string;bytes:number}[]};');
	lines.push("// run_luau -> {data:{ok,value,logs,truncated?}}; value is JSON, filter in JS & return only the answer");
	lines.push("// gizmo.lib.<Name> & gizmo.state persist per place/DataModel; define({name,source}) once, never resend helpers");
	lines.push("// final return capped at 8k chars; overflow spills to out(id,{offset?,limit?,grep?})");
	lines.push("// Pass {luau} alone for pure Luau (no JS wrapper); after building, return gizmo.Scene.Lint(root): z-fighting, floating, unanchored, buried parts; skipped = not checked");
	lines.push("// Core gizmo.* (all async -> Promise<Res>):");
	lines.push("status() // server port, connected places, token");
	lines.push("help(toolOrQuery?:string,opts?:{full?:boolean}) // concise docs (full:true for complete text)");
	lines.push("out(id:string,opts?:{offset?:number;limit?:number;grep?:string}) // read spilled output");
	if (places.length > 1) {
		lines.push(`places():string[] // ${places.join(", ")}`);
		lines.push("place(name:string) // target a place");
	}
	for (const tool of core) {
		const { params, optional } = compactArgsSignature(tool.inputSchema);
		const argSpec = params ? `${optional ? "?" : ""}${params}` : "";
		const summary = INLINE_SUMMARIES[tool.name] ?? firstSentence(tool.description);
		const comment = summary ? ` // ${summary}` : "";
		lines.push(`${tool.name}(${argSpec})${comment}`);
	}
	if (specialized.length > 0) {
		lines.push(`// More tools (call gizmo.help("name") for args): ${specialized.map((t) => t.name).join(", ")}`);
	}

	return lines.join("\n");
}

function formatDetailedTool(tool: Tool): string {
	const lines: string[] = [];
	const flags: string[] = [];
	if (tool.annotations?.readOnlyHint) flags.push("readOnly");
	if (tool.annotations?.destructiveHint) flags.push("destructive");
	if (tool.annotations?.idempotentHint) flags.push("idempotent");
	const tagSuffix = flags.length > 0 ? ` [${flags.join(", ")}]` : "";

	lines.push(`## gizmo.${tool.name}${tagSuffix}`);
	if (tool.description) lines.push(tool.description);

	const props = (tool.inputSchema?.properties ?? {}) as Record<string, JsonSchema>;
	const required = new Set(Array.isArray(tool.inputSchema?.required) ? (tool.inputSchema.required as string[]) : []);
	const entries = Object.entries(props);
	if (entries.length > 0) {
		lines.push("Parameters:");
		for (const [key, spec] of entries) {
			const req = required.has(key) ? "required" : "optional";
			const typeStr = renderType(spec, 0);
			const desc = typeof spec.description === "string" ? ` — ${spec.description}` : "";
			const def = spec.default !== undefined ? ` (default: ${JSON.stringify(spec.default)})` : "";
			lines.push(`  - ${key} (${typeStr}, ${req})${def}${desc}`);
		}
	} else {
		lines.push("Parameters: none");
	}

	if (tool.outputSchema) {
		lines.push(`Output schema: ${renderType(tool.outputSchema, 0)}`);
	}
	return lines.join("\n");
}

function formatConciseTool(tool: Tool): string {
	const { params, optional } = compactArgsSignature(tool.inputSchema);
	const argSpec = params ? `${optional ? "?" : ""}${params}` : "";
	const lines: string[] = [];
	lines.push(`## gizmo.${tool.name}(${argSpec})`);
	const summary = firstSentence(tool.description);
	if (summary) lines.push(summary);

	const props = (tool.inputSchema?.properties ?? {}) as Record<string, JsonSchema>;
	const required = new Set(Array.isArray(tool.inputSchema?.required) ? (tool.inputSchema.required as string[]) : []);
	const entries = Object.entries(props).filter(([key]) => !OMITTED_COMPACT_PARAMS.has(key));
	for (const [key, spec] of entries) {
		const req = required.has(key) ? "req" : "opt";
		const typeStr = renderType(spec, 0, true);
		const brief = firstSentence(typeof spec.description === "string" ? spec.description : undefined);
		lines.push(`- ${key} (${typeStr}, ${req})${brief ? `: ${brief}` : ""}`);
	}
	const example = (tool as Tool & { example?: string }).example;
	if (typeof example === "string" && example.length > 0) {
		lines.push(`Example: ${example}`);
	}
	lines.push(`(Use gizmo.help("${tool.name}", {full:true}) for complete docs.)`);
	const out = lines.join("\n");
	if (out.length <= SHORT_HELP_MAX_CHARS) return out;
	const footer = `\n…(Use gizmo.help("${tool.name}", {full:true}) for complete docs.)`;
	return out.slice(0, SHORT_HELP_MAX_CHARS - footer.length) + footer;
}

/** On-demand documentation lookup backing `gizmo.help`. Concise by default; pass `full: true` for complete text. */
export function searchCatalog(tools: Tool[], query?: string, toolName?: string, full = false): string {
	const { places, baseTools } = parseCatalog(tools);
	const statusTool = tools.find((t) => t.name === "gizmo_status");
	const searchable: Tool[] = statusTool
		? [{ ...statusTool, name: "status" }, ...baseTools]
		: baseTools;
	const renderTool = full ? formatDetailedTool : formatConciseTool;

	if (toolName) {
		const normalized = toolName.replace(/^gizmo\./, "").replace(/^.*__/, "");
		const exact = searchable.find((t) => t.name === normalized || (normalized === "gizmo_status" && t.name === "status"));
		if (!exact) {
			const available = searchable.map((t) => t.name).join(", ");
			return `No tool named "${toolName}". Available: ${available}`;
		}
		return renderTool(exact);
	}

	if (!query || query.trim().length === 0) {
		const header = places.length > 1 ? `Connected places: ${places.join(", ")}\n\n` : "";
		return header + searchable.map((t) => `- gizmo.${t.name}: ${firstSentence(t.description)}`).join("\n");
	}

	const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
	const matches = searchable.filter((tool) => {
		const haystack = `${tool.name} ${tool.description ?? ""} ${JSON.stringify(tool.inputSchema ?? {})}`.toLowerCase();
		return terms.every((term) => haystack.includes(term));
	});

	if (matches.length === 0) {
		return `No tools matched "${query}". Available: ${searchable.map((t) => t.name).join(", ")}`;
	}
	return matches.map(renderTool).join("\n\n");
}
