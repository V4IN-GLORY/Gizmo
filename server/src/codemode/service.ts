import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { config } from "../config.js";
import type { ToolService } from "../mcp.js";
import type { ProgressUpdate } from "../bridge/session.js";
import { QuickJsExecutor, preloadQuickJs, type CodeExecutor } from "./executor.js";
import { withErrorHint } from "./error-hints.js";
import { LuauHistory, type LuauEdit, type LuauPayload } from "./luau-history.js";
import { buildCompactDeclaration, parseCatalog, searchCatalog } from "./schema-to-ts.js";
import {
	DEFAULT_MAX_RETURN_CHARS,
	MAX_ALLOWED_RETURN_CHARS,
	SpillStore,
	defaultSpillStore,
} from "../spill.js";

const REVISION_NOTICE_RE = /^\[the place changed — now at revision \d+; earlier reads may be stale\]$/;
const ONE_OFF_CODE_RULE =
	"REQUIRED for one-off Luau (builds, checks, anything not saved as a Script): no type annotations, comments or indentation, short local names, inline values used once. " +
	"Project style rules cover only Scripts saved in the place. To fix a long `luau` you already sent, pass `edits` instead of resending it.\n\n";

const BUILD_DETAIL_RULE =
	"When building: follow what the user specified, then default to more detail. Big structures suit parts. The small things in a scene and natural or flowing shapes are what usually look bad, " +
	"so give those real outlines and smooth surfaces, never stacked primitives or stepped edges. Use one part where one would do, and leave no gaps at joints. " +
	"Before building a scene, split everything in it into two short lists and show the user: parts (structure) and meshes (the small and natural things, ideally all of them). If they haven't said, ask once in the same message if meshes are fine (EditableMesh, uploaded to their account through AssetService); use parts if they say no or can't answer. Never install mesh tools.\n\n";

const HYBRID_DIRECT_TOOLS = new Set(["run_luau", "query", "playtest"]);

interface CollectedImage {
	type: "image";
	data: string;
	mimeType: string;
}

export interface CodeModeOptions {
	executor?: CodeExecutor;
	disabledTools?: ReadonlySet<string>;
	timeoutMs?: number;
	/** When true, exposes core direct MCP tools alongside `execute` so the model can pick per task. */
	hybrid?: boolean;
	/** Optional spill store for testing; defaults to `defaultSpillStore`. */
	spillStore?: SpillStore;
}

function baseNameOf(toolName: string): string {
	const sep = toolName.indexOf("__");
	return sep > 0 ? toolName.slice(sep + 2) : toolName;
}

function parseEdits(raw: unknown): LuauEdit[] | undefined {
	if (!Array.isArray(raw) || raw.length === 0) return undefined;
	const valid = raw.every((edit) => typeof edit?.old === "string" && edit.old.length > 0 && typeof edit.new === "string");
	return valid ? raw : undefined;
}

function tryParseJson(text: string): unknown {
	const trimmed = text.trim();
	if (trimmed.length === 0) return undefined;
	const first = trimmed[0];
	if (first !== "{" && first !== "[") return undefined;
	try {
		return JSON.parse(trimmed);
	} catch {
		return undefined;
	}
}

/** Collects image indices referenced in a returned JS value so unreturned images aren't attached. */
function collectReferencedImageIndices(value: unknown, maxIndex: number, out = new Set<number>()): Set<number> {
	if (!value || typeof value !== "object") return out;
	if (Array.isArray(value)) {
		for (const item of value) collectReferencedImageIndices(item, maxIndex, out);
		return out;
	}
	const rec = value as Record<string, unknown>;
	if (
		typeof rec.index === "number" &&
		Number.isInteger(rec.index) &&
		rec.index >= 0 &&
		rec.index < maxIndex &&
		typeof rec.mimeType === "string" &&
		typeof rec.bytes === "number"
	) {
		out.add(rec.index);
	}
	for (const val of Object.values(rec)) {
		collectReferencedImageIndices(val, maxIndex, out);
	}
	return out;
}

export function codeModeService(inner: ToolService, options: CodeModeOptions = {}): ToolService {
	const executor = options.executor ?? new QuickJsExecutor();
	if (!options.executor) preloadQuickJs();
	const disabled = options.disabledTools ?? config.disabledTools;
	const timeoutMs = options.timeoutMs ?? config.codeTimeoutMs;
	const hybrid = options.hybrid ?? config.mode === "hybrid";
	const history = new LuauHistory();
	const spill = options.spillStore ?? defaultSpillStore;

	let cachedVisibleTools: Tool[] | undefined;
	let cachedMetaTools: Tool[] | undefined;

	const invalidate = () => {
		cachedVisibleTools = undefined;
		cachedMetaTools = undefined;
	};

	const listeners = new Set<() => void>();
	const onInnerChanged = () => {
		invalidate();
		for (const listener of listeners) listener();
	};
	inner.onChanged(onInnerChanged);

	const getVisibleTools = async (): Promise<Tool[]> => {
		if (!cachedVisibleTools) {
			const all = await inner.list();
			cachedVisibleTools =
				disabled.size === 0 ? all : all.filter((tool) => !disabled.has(baseNameOf(tool.name)));
		}
		return cachedVisibleTools;
	};

	const buildMetaTools = async (): Promise<Tool[]> => {
		if (cachedMetaTools) return cachedMetaTools;

		const visible = await getVisibleTools();
		const dts = buildCompactDeclaration(visible);

		const executeTool: Tool = {
			name: "execute",
			description:
				(hybrid
					? "Code Mode (use for multi-step workflows, loops, or Edit+playtest+cleanup chaining in ONE call): run async JS/TS in a QuickJS sandbox with `gizmo.*` bindings and `return` only the final result. Put Luau in `luau` (string or {name:src}), not in JS strings.\n\n"
					: "Run async JS/TS in a QuickJS sandbox with `gizmo.*` bindings. Chain setup, `playtest({action:'run'})`, verification, and cleanup in ONE call; `return` only the final result. Put Luau in `luau` (string or {name:src}), not in JS strings.\n\n") +
				ONE_OFF_CODE_RULE +
				BUILD_DETAIL_RULE +
				dts,
			inputSchema: {
				type: "object",
				properties: {
					code: { type: "string", description: "Async JS/TS body using `await gizmo.<tool>(args)` and `return`. Optional when `luau` is a string." },
					luau: {
						description: "Raw Luau source (string, or {name:src} map) exposed as frozen `luau` inside `code`. If `code` is omitted and `luau` is a string, runs `gizmo.run_luau({code:luau})` directly.",
						oneOf: [
							{ type: "string" },
							{ type: "object", additionalProperties: { type: "string" } },
						],
					},
					edits: {
						type: "array",
						description: "Fixes a `luau` sent earlier in this session: exact replacements, each `old` matching once. Runs the patched source with that call's `code` unless you pass a new `code`. Use instead of `luau`.",
						items: {
							type: "object",
							properties: { old: { type: "string" }, new: { type: "string" } },
							required: ["old", "new"],
						},
					},
					maxReturnChars: {
						type: "integer",
						description: `Optional return text cap (default ${DEFAULT_MAX_RETURN_CHARS}, max ${MAX_ALLOWED_RETURN_CHARS}). Overflow spills to gizmo.out(id).`,
						minimum: 256,
						maximum: MAX_ALLOWED_RETURN_CHARS,
					},
				},
			},
			annotations: { title: "Execute Gizmo code", openWorldHint: false },
			_meta: { "anthropic/alwaysLoad": true },
		};

		if (hybrid) {
			const direct = visible.filter((tool) => HYBRID_DIRECT_TOOLS.has(baseNameOf(tool.name)));
			cachedMetaTools = [executeTool, ...direct];
		} else {
			cachedMetaTools = [executeTool];
		}
		return cachedMetaTools;
	};

	const runExecute = async (
		code: string,
		luau: LuauPayload | undefined,
		maxReturnChars: number,
		onProgress?: (update: ProgressUpdate) => void,
	): Promise<CallToolResult> => {
		const visible = await getVisibleTools();
		const { places } = parseCatalog(visible);
		const validNames = new Set(visible.map((t) => t.name));

		const collectedImages: CollectedImage[] = [];
		let latestRevisionNotice: string | undefined;
		let resetDeadline: (() => void) | undefined;

		const invoke = async (rawName: string, args: Record<string, unknown>): Promise<unknown> => {
			if (rawName === "gizmo_help") {
				const tool = typeof args.tool === "string" ? args.tool : undefined;
				const query = typeof args.query === "string" ? args.query : undefined;
				const full = args.full === true;
				return { text: searchCatalog(visible, query, tool, full) };
			}
			if (rawName === "gizmo_out") {
				const id = typeof args.id === "string" ? args.id : "";
				const read = spill.read(id, {
					offset: typeof args.offset === "number" ? args.offset : undefined,
					limit: typeof args.limit === "number" ? args.limit : undefined,
					grep: typeof args.grep === "string" ? args.grep : undefined,
				});
				if (!read.ok) throw new Error(read.text);
				return { text: read.text };
			}

			const base = baseNameOf(rawName);
			if (disabled.has(base)) {
				throw new Error(`Tool "${base}" is disabled.`);
			}

			if (!validNames.has(rawName)) {
				if (places.length > 1 && !rawName.includes("__") && rawName !== "gizmo_status" && rawName !== "define" && rawName !== "libs") {
					throw new Error(
						`Multiple Studio places are connected (${places.join(", ")}). Use gizmo.place("<place>").${rawName}(args).`,
					);
				}
				const available = [...validNames].map(baseNameOf).filter((v, i, a) => a.indexOf(v) === i);
				throw new Error(`Unknown Gizmo tool "${rawName}". Available: ${available.join(", ")}`);
			}

			const innerProgress = (update: ProgressUpdate) => {
				resetDeadline?.();
				if (!onProgress) return;
				onProgress({
					...update,
					message: update.message ? `[${base}] ${update.message}` : `[${base}]`,
				});
			};

			// In code mode, default run_luau to structured JSON output so JS can filter/aggregate before returning.
			const callArgs =
				base === "run_luau" && args.format === undefined
					? { ...args, format: "json" }
					: args;

			const result = await inner.call(rawName, callArgs, innerProgress);
			resetDeadline?.();

			const textParts: string[] = [];
			const imageRefs: { index: number; mimeType: string; bytes: number }[] = [];

			for (const block of result.content ?? []) {
				if (block.type === "text") {
					if (REVISION_NOTICE_RE.test(block.text)) {
						latestRevisionNotice = block.text;
					} else {
						textParts.push(block.text);
					}
				} else if (block.type === "image") {
					const index = collectedImages.length;
					collectedImages.push({ type: "image", data: block.data, mimeType: block.mimeType });
					imageRefs.push({
						index,
						mimeType: block.mimeType,
						bytes: Math.floor((block.data.length * 3) / 4),
					});
				}
			}

			const text = textParts.join("\n");
			if (result.isError) {
				throw new Error(withErrorHint(text || `${base} failed`));
			}

			// Deduplicate payloads: when structured/JSON data is present, omit redundant `text` copy.
			const parsedData = result.structuredContent ?? tryParseJson(text);
			const out: Record<string, unknown> = parsedData !== undefined ? { data: parsedData } : { text };
			if (imageRefs.length > 0) out.images = imageRefs;
			return out;
		};

		const execResult = await executor.execute(code, {
			timeoutMs,
			places,
			luau,
			invoke,
			onResetDeadline: (reset) => {
				resetDeadline = reset;
			},
		});

		const sections: string[] = [];
		if (execResult.logs.length > 0) {
			sections.push(`[console]\n${execResult.logs.join("\n")}`);
		}

		if (execResult.error) {
			sections.push(withErrorHint(execResult.error));
			if (latestRevisionNotice) sections.push(latestRevisionNotice);
			// Never attach collected images on error — they waste vision tokens on failed runs.
			return {
				content: [{ type: "text", text: spill.cap(sections.join("\n\n"), maxReturnChars).text }],
				isError: true,
			};
		}

		// Only attach images whose `{index, mimeType, bytes}` ref was actually returned by the script.
		const returnedImageIndices = collectReferencedImageIndices(execResult.value, collectedImages.length);
		const attachedImages: CollectedImage[] = [];
		for (const idx of returnedImageIndices) {
			const img = collectedImages[idx];
			if (img) attachedImages.push(img);
		}

		if (execResult.value !== undefined) {
			const serialized =
				typeof execResult.value === "string"
					? execResult.value
					: JSON.stringify(execResult.value);
			sections.push(spill.cap(serialized, maxReturnChars).text);
		} else if (sections.length === 0 && attachedImages.length === 0) {
			sections.push("(no return value)");
		}

		if (latestRevisionNotice) sections.push(latestRevisionNotice);

		const content: CallToolResult["content"] = [];
		if (sections.length > 0) {
			content.push({ type: "text", text: sections.join("\n\n") });
		}
		for (const img of attachedImages) {
			content.push(img);
		}

		return { content };
	};

	return {
		list: () => buildMetaTools(),
		call: async (name, args, onProgress): Promise<CallToolResult> => {
			if (name === "execute") {
				const rawLuau = args.luau;
				let luau: LuauPayload | undefined;
				if (rawLuau !== undefined) {
					if (typeof rawLuau === "string") {
						luau = rawLuau;
					} else if (typeof rawLuau === "object" && rawLuau !== null && !Array.isArray(rawLuau)) {
						const map: Record<string, string> = {};
						for (const [k, v] of Object.entries(rawLuau as Record<string, unknown>)) {
							if (typeof v !== "string") {
								return { content: [{ type: "text", text: `luau.${k} must be a string.` }], isError: true };
							}
							map[k] = v;
						}
						luau = map;
					} else {
						return { content: [{ type: "text", text: "`luau` must be a string or Record<string, string>." }], isError: true };
					}
				}

				let code = typeof args.code === "string" ? args.code : "";
				if (args.edits !== undefined) {
					const edits = parseEdits(args.edits);
					if (!edits || luau !== undefined) {
						const problem = edits ? "Pass `edits` or `luau`, not both." : "`edits` must be a non-empty array of {old, new} strings.";
						return { content: [{ type: "text", text: problem }], isError: true };
					}
					const outcome = history.edit(edits);
					if (!outcome.ok) return { content: [{ type: "text", text: outcome.error }], isError: true };
					luau = outcome.sent.luau;
					if (code.trim().length === 0) code = outcome.sent.code;
				}
				if (code.trim().length === 0) {
					if (typeof luau === "string" && luau.trim().length > 0) {
						code = "return await gizmo.run_luau({ code: luau });";
					} else {
						return { content: [{ type: "text", text: "`code` must be a non-empty string (or pass a non-empty string in `luau`)." }], isError: true };
					}
				}

				if (luau !== undefined) history.record({ luau, code });

				const maxReturnChars =
					typeof args.maxReturnChars === "number" && Number.isFinite(args.maxReturnChars)
						? Math.max(256, Math.min(Math.floor(args.maxReturnChars), MAX_ALLOWED_RETURN_CHARS))
						: DEFAULT_MAX_RETURN_CHARS;

				return runExecute(code, luau, maxReturnChars, onProgress);
			}
			if (hybrid) {
				const visible = await getVisibleTools();
				if (visible.some((tool) => tool.name === name && HYBRID_DIRECT_TOOLS.has(baseNameOf(tool.name)))) {
					return inner.call(name, args, onProgress);
				}
			}
			return {
				content: [{ type: "text", text: `Unknown tool "${name}". Use "execute" (with gizmo.${name} or gizmo.help()).` }],
				isError: true,
			};
		},
		onChanged: (listener) => void listeners.add(listener),
		offChanged: (listener) => void listeners.delete(listener),
	};
}
