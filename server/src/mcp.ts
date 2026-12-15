import { queryCode, queryTool } from "./query.js";
import { extendPlaytestTool, runPlaytestOnce } from "./playtest-run.js";
import { codeModeService } from "./codemode/service.js";
import { createHash } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
	type CallToolResult,
	type Tool,
	type ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import { config, log } from "./config.js";
import { LIB_NAME_RE, defaultLibStore, hashSource } from "./libs.js";
import { RETRY_KEY, type ToolDefinition, type ToolResult } from "./protocol.js";
import { settle } from "./postprocess.js";
import { RetryCache } from "./retry-cache.js";
import { DEFAULT_MAX_RETURN_CHARS, defaultSpillStore } from "./spill.js";
import type { ExposedTool, SessionRegistry } from "./bridge/registry.js";
import { routeFor } from "./bridge/routing.js";
import type { ProgressUpdate, Session } from "./bridge/session.js";

const EAGER_TOOLS = new Set(["run_luau", "playtest"]);
const PEER_WAIT_MS = { solo: 20_000, multiplayer: 90_000 }; // solo peers attach in a second or two; a cold 8-client launch runs close to a minute

const mode = process.env.GIZMO_QUERY_MODE ?? "query";
const useQuery = mode === "query" || mode === "defer";
const helperHint = "Prefer gizmo.Find, gizmo.Rows, gizmo.Count and gizmo.Grep over loops in run_luau. Return plain tables. ";

export function clientTools(tools: Tool[]): Tool[] {
	return tools.flatMap((tool): Tool[] => {
		if (/(^|__)playtest$/.test(tool.name)) {
			return [extendPlaytestTool(tool)];
		}
		if (!useQuery && mode !== "helpers") return [tool];
		if (!/(^|__)run_luau$/.test(tool.name) || !tool.description?.includes("gizmo.Rows")) return [tool];
		const luau = { ...tool, description: helperHint + tool.description };
		if (!useQuery) return [luau];
		const name = tool.name.replace(/run_luau$/, "query");
		if (tools.some(other => other.name === name)) return [luau];
		if (mode === "defer") {
			luau._meta = { ...luau._meta };
			delete luau._meta["anthropic/alwaysLoad"];
		}
		return [queryTool(name), luau];
	});
}

const SERVER_INSTRUCTIONS =
	"Before calling a tool, group work whose inputs are already known. " +
	"Use one call when the tool accepts a list. Send independent reads together where the client supports it. " +
	"Wait when a result determines the next input or when actions share mutable Studio state. " +
	(useQuery ? "Prefer query for Edit inspection. For custom logic or edits use run_luau. " + helperHint :
		mode === "helpers" ? helperHint :
		"For custom counts, filters or property lists, one run_luau read can return the exact result as a plain table, not a JSON string. ") +
	"For one-shot playtest checks, use playtest with action:'run' (pass server/client Luau and/or logs:true) instead of separate start/get_logs/stop calls. " +
	"Answer once the results cover the question. " +
	"Look up additional tools only when you need their capabilities. " +
	"Use one run_timeline for a planned playtest and put known profiling targets in one profile_scripts call. " +
	"Wait for mount_story with keep=true to finish before calling audit_ui on that mount.\n\n" +
	"For a security audit, start with the project's server-side remote handlers and the validation helpers they call. " +
	"Check authorization, input validation, server-owned state, and rate limits before recommending fixes.";

const RETRY_KEY_DESCRIPTION =
	"Optional. An id you choose for this attempt. Reuse the same value when retrying " +
	"after a timeout and the first result is returned instead of the work running twice.";

/**
 * What the stdio MCP server needs from whoever owns the tools. The primary process serves it
 * from its registry; a proxy process serves it over a socket to the primary (see proxy.ts).
 */
export interface ToolService {
	list(): Tool[] | Promise<Tool[]>;
	call(name: string, args: Record<string, unknown>, onProgress?: (update: ProgressUpdate) => void): Promise<CallToolResult>;
	/** Fires whenever the tool list may have changed. */
	onChanged(listener: () => void): void;
	offChanged(listener: () => void): void;
}

/**
 * Served by this process, not by a plugin, so it's there even when no place is connected. It's
 * the first thing to call when tools are listed but every call says the place isn't connected.
 */
const STATUS_TOOL: Tool = {
	name: "gizmo_status",
	description:
		"Reports what this Gizmo server can see: the port it owns, every Studio session connected to it " +
		"(place name and id), places it remembers from earlier, and where the auth token lives. Call it " +
		"first when tools are listed but a call says the place isn't connected.",
	inputSchema: { type: "object", properties: {} },
	annotations: { title: "Gizmo status", readOnlyHint: true },
};

const DEFINE_TOOL: Tool = {
	name: "define",
	description:
		"Define or update one or more reusable Luau libraries stored per place on the Gizmo server and exposed as `gizmo.lib.<Name>` in Edit, server, client, and game-VM snippets. Pass `{name, source}` or `{libs: {Name: source, ...}}`. Compiles immediately and returns `{name, hash, exports}` (or `{libs: [...]}`). Pass `source: \"\"` to delete.",
	inputSchema: {
		type: "object",
		properties: {
			name: { type: "string", description: "PascalCase identifier (e.g. `Build`, `Kit`)." },
			source: { type: "string", description: "Luau module source returning a table of helpers. Empty string deletes the library." },
			libs: {
				type: "object",
				description: "Optional batch map `{Name: source, ...}` to define multiple libraries in one call.",
				additionalProperties: { type: "string" },
			},
			place: { type: "string", description: "Optional place name when multiple Studio windows are connected." },
		},
	},
	annotations: { title: "Define reusable Luau library", idempotentHint: true },
};

const LIBS_TOOL: Tool = {
	name: "libs",
	description: "List reusable Luau libraries stored for this place (`name`, `hash`, `exports`, `bytes`).",
	inputSchema: {
		type: "object",
		properties: {
			place: { type: "string", description: "Optional place name when multiple Studio windows are connected." },
		},
	},
	annotations: { title: "List Luau libraries", readOnlyHint: true, idempotentHint: true },
};

const LIB_SHIP_TOOLS = new Set(["run_luau", "run_timeline", "timeline_part"]);

function resolveEditSession(registry: SessionRegistry, place?: string): { session?: Session; error?: string } {
	const exposed = registry.list();
	const bySession = new Map<string, Session>();
	for (const item of exposed) {
		if (item.session?.isOpen) bySession.set(item.session.sessionId, item.session);
	}
	const sessions = [...bySession.values()];
	if (sessions.length === 0) {
		return { error: "No Roblox Studio place is connected. Open a place with the Gizmo plugin enabled." };
	}
	if (place) {
		const match = sessions.find((s) => s.placeName === place || s.placeId === place);
		if (!match) return { error: `No connected place named "${place}". Connected: ${sessions.map((s) => s.placeName).join(", ")}` };
		return { session: match };
	}
	if (sessions.length > 1) {
		return { error: `Multiple places connected (${sessions.map((s) => s.placeName).join(", ")}). Pass \`place\`.` };
	}
	return { session: sessions[0] };
}

async function defineSingleLib(
	session: Session,
	name: string,
	source: string,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
	if (!LIB_NAME_RE.test(name)) {
		return { ok: false, error: `Invalid library name "${name}". Must match ${LIB_NAME_RE} (e.g. "Build").` };
	}
	if (source.trim().length === 0) {
		const existed = defaultLibStore.delete(session.placeId, name);
		session.shippedLibs.set(name, ""); // the next call tells Studio to drop it
		return { ok: true, data: { name, deleted: existed } };
	}
	const hash = hashSource(source);
	try {
		const reply = await session.call("run_luau", {
			code: "return nil",
			format: "json",
			_defineLib: { name, hash, source },
		});
		if (reply.isError) {
			const text = reply.content.map((c) => (c.type === "text" ? c.text : "")).filter(Boolean).join("\n");
			return { ok: false, error: text || `Failed to compile library ${name}` };
		}
		const structured = reply.structuredContent as { value?: { exports?: unknown } } | undefined;
		const rawExports =
			structured?.value && typeof structured.value === "object"
				? (structured.value as { exports?: unknown }).exports
				: undefined;
		const exportsList = Array.isArray(rawExports) ? rawExports.map(String) : [];
		const stored = defaultLibStore.set(session.placeId, name, source, exportsList);
		session.shippedLibs.set(name, stored.hash);
		return { ok: true, data: { name: stored.name, hash: stored.hash, exports: stored.exports } };
	} catch (err) {
		return { ok: false, error: (err as Error).message };
	}
}

async function handleDefine(registry: SessionRegistry, args: Record<string, unknown>): Promise<CallToolResult> {
	const place = typeof args.place === "string" ? args.place : undefined;
	const { session, error } = resolveEditSession(registry, place);
	if (!session) return errorResult(error ?? "No connected Studio session.");

	if (args.libs && typeof args.libs === "object" && !Array.isArray(args.libs)) {
		const entries = Object.entries(args.libs as Record<string, unknown>);
		if (entries.length === 0) {
			return errorResult("`libs` map is empty.");
		}
		const results: Record<string, unknown>[] = [];
		for (const [rawName, rawSource] of entries) {
			if (typeof rawSource !== "string") {
				return errorResult(`Library "${rawName}" source must be a string.`);
			}
			const res = await defineSingleLib(session, rawName.trim(), rawSource);
			if (!res.ok) return errorResult(res.error);
			results.push(res.data);
		}
		const data = { libs: results };
		return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
	}

	const name = typeof args.name === "string" ? args.name.trim() : "";
	const source = typeof args.source === "string" ? args.source : undefined;
	if (source === undefined) {
		return errorResult("Pass `{name, source}` or `{libs: {Name: source, ...}}`.");
	}
	const res = await defineSingleLib(session, name, source);
	if (!res.ok) return errorResult(res.error);
	return { content: [{ type: "text", text: JSON.stringify(res.data) }], structuredContent: res.data };
}

function handleLibs(registry: SessionRegistry, args: Record<string, unknown>): CallToolResult {
	const place = typeof args.place === "string" ? args.place : undefined;
	const { session, error } = resolveEditSession(registry, place);
	if (!session) return errorResult(error ?? "No connected Studio session.");
	const libs = defaultLibStore.list(session.placeId);
	const data = { place: session.placeName, libs };
	return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function statusReport(registry: SessionRegistry): CallToolResult {
	const lines = [
		`gizmo pid ${process.pid} owns ws://${config.host}:${config.port} (this is the primary)`,
		`token: ${config.tokenPath} -- the plugin's Token field must hold this file's contents`,
		`tool cache: ${config.manifestPath}`,
		...registry.describe(),
	];
	if (!registry.hasSessions()) {
		lines.push(
			"",
			"If your place isn't in the connected list: open the Gizmo panel in Studio (Plugins tab), check the",
			"status word -- 'refused' is a wrong token or old plugin, 'not connected' means Connect wasn't",
			"pressed, 'connecting' with no progress means nothing is listening on that port. This server",
			"prints the reason for every connection it refuses to its stderr.",
		);
	}
	return { content: [{ type: "text", text: lines.join("\n") }] };
}

export function localService(registry: SessionRegistry): ToolService {
	const retries = new RetryCache();
	return {
		list: () => [STATUS_TOOL, DEFINE_TOOL, LIBS_TOOL, ...registry.list().map(advertise)],
		call: (name, args, onProgress) => {
			if (name === STATUS_TOOL.name) return Promise.resolve(statusReport(registry));
			if (name === DEFINE_TOOL.name) return handleDefine(registry, args);
			if (name === LIBS_TOOL.name) return Promise.resolve(handleLibs(registry, args));
			return callLocal(registry, retries, name, args, onProgress);
		},
		onChanged: (listener) => void registry.on("changed", listener),
		offChanged: (listener) => void registry.off("changed", listener),
	};
}

const CODE_MODE_INSTRUCTIONS =
	"Gizmo Code Mode: finish the entire task in ONE `execute` call whenever possible—chain Edit setup, " +
	"`gizmo.playtest({action:'run', players?, server?, client?, logs?})`, verification, and `try/finally` cleanup in one terse script, and return only the final answer. " +
	"Call `gizmo.help('tool')` inside `execute` only if you need full docs for a specialized tool. " +
	"In `run_luau`, prefer `gizmo.Find`, `gizmo.Rows`, `gizmo.Count`, `gizmo.Grep` and return plain tables.";

const HYBRID_MODE_INSTRUCTIONS =
	"Gizmo Hybrid Mode: pick the right interface per task—\n" +
	"- Use direct MCP tools (`query`, `run_luau`, `playtest`) for a quick single operation.\n" +
	"- Use `execute` (Code Mode) whenever a task needs 2+ tool calls, loops, Edit setup + `playtest({action:'run'})` + cleanup, or filtering large outputs—chain the whole workflow in ONE `execute` script and return only the final answer.\n" +
	"In `run_luau`, prefer `gizmo.Find`, `gizmo.Rows`, `gizmo.Count`, `gizmo.Grep` and return plain tables.";

function enhancedService(service: ToolService): ToolService {
	return {
		list: async () => clientTools(await service.list()),
		call: async (name, args, onProgress) => {
			if (/(^|__)playtest$/.test(name) && args.action === "run") {
				return runPlaytestOnce(service, name, args, onProgress);
			}
			if (useQuery && /(^|__)query$/.test(name)) {
				const tools = await service.list();
				if (!tools.some(tool => tool.name === name) && clientTools(tools).some(tool => tool.name === name)) {
					try {
						return await service.call(name.replace(/query$/, "run_luau"), { code: queryCode(args) }, onProgress);
					} catch (err) {
						return errorResult((err as Error).message);
					}
				}
			}
			return service.call(name, args, onProgress);
		},
		onChanged: (listener) => service.onChanged(listener),
		offChanged: (listener) => service.offChanged(listener),
	};
}

export async function startMcp(service: ToolService): Promise<Server> {
	const enhanced = enhancedService(service);
	const exposed =
		config.mode === "classic"
			? enhanced
			: codeModeService(enhanced, { hybrid: config.mode === "hybrid" });
	const instructions =
		config.mode === "code"
			? CODE_MODE_INSTRUCTIONS
			: config.mode === "hybrid"
				? HYBRID_MODE_INSTRUCTIONS
				: SERVER_INSTRUCTIONS;

	const server = new Server(
		{ name: "gizmo", version: "0.1.0" },
		{ capabilities: { tools: { listChanged: true } }, instructions },
	);

	server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: await exposed.list() }));

	server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
		const progressToken = request.params._meta?.progressToken;
		const onProgress =
			progressToken === undefined
				? undefined
				: (update: ProgressUpdate) => {
						server
							.notification({ method: "notifications/progress", params: { progressToken, ...update } })
							.catch(() => {});
					};
		const args = (request.params.arguments ?? {}) as Record<string, unknown>;
		const result = await exposed.call(request.params.name, args, onProgress);
		// Cap direct-tool text replies at the MCP boundary (code mode already caps its own `execute` return).
		if (request.params.name !== "execute" && !result.structuredContent) {
			return capDirectResult(result);
		}
		return result;
	});

	exposed.onChanged(() => {
		server.notification({ method: "notifications/tools/list_changed" }).catch(() => {
			// the client may not be connected yet; the next tools/list picks it up
		});
	});

	await server.connect(new StdioServerTransport());
	log(`MCP stdio transport ready (mode=${config.mode})`);
	return server;
}

async function callLocal(
	registry: SessionRegistry,
	retries: RetryCache,
	name: string,
	args: Record<string, unknown>,
	onProgress?: (update: ProgressUpdate) => void,
): Promise<CallToolResult> {
	const exposed = registry.resolve(name);
	if (!exposed) return errorResult(`No tool named "${name}" is registered.`);

	const session = exposed.session;
	if (!session?.isOpen) {
		return errorResult(
			`"${exposed.placeName}" is not connected, so ${exposed.tool.name} can't run. ` +
				"Open that place in Roblox Studio with the Gizmo plugin enabled.",
		);
	}

	const { target, problem } = routeFor(session, args);
	if (!target) return errorResult(problem ?? "nowhere to run that");
	const conditional = target === session && supportsRevisions(exposed.tool);
	const { ifRevision, ...readArgs } = args;
	const cacheKey = conditional && ifRevision !== undefined ? undefined : retryKeyFor(exposed, args);
	if (cacheKey) {
		const cached = retries.get(cacheKey);
		if (cached) {
			log(`returning the cached result for ${exposed.tool.name} (${String(args[RETRY_KEY])})`);
			return cached;
		}
	}

	try {
		let callArgs: Record<string, unknown> = conditional ? readArgs : args;
		let libDiff: ReturnType<typeof defaultLibStore.diffForSession> | undefined;
		if (LIB_SHIP_TOOLS.has(exposed.tool.name)) {
			libDiff = defaultLibStore.diffForSession(session.placeId, target.shippedLibs);
			if (libDiff.toShip || libDiff.toDelete) {
				callArgs = {
					...callArgs,
					...(libDiff.toShip ? { _libs: libDiff.toShip } : {}),
					...(libDiff.toDelete ? { _libsDeleted: libDiff.toDelete } : {}),
				};
			}
		}

		const reply = await target.call(exposed.tool.name, callArgs, onProgress);
		if (libDiff && (libDiff.toShip || libDiff.toDelete) && !reply.isError) {
			defaultLibStore.markShipped(target.shippedLibs, libDiff);
		}
		const settled = await settle(await awaitPeers(registry, session, reply));
		const result = withRevisionNotice(
			conditional ? validateRead(exposed, readArgs, ifRevision, settled) : settled,
			session,
		);
		// Only a real reply is cached � a timeout is exactly what's worth retrying.
		if (cacheKey) retries.set(cacheKey, result);
		return result;
	} catch (err) {
		return errorResult((err as Error).message);
	}
}

/**
 * A playtest start hands back before Studio has launched anything. Waiting here for the peers to
 * attach saves the agent a status-poll turn, and its next server or client call can't miss.
 */
async function awaitPeers(registry: SessionRegistry, session: Session, reply: ToolResult): Promise<ToolResult> {
	if (reply.postProcess?.kind !== "awaitPeers") return reply;
	const { postProcess, ...rest } = reply;
	const players = typeof postProcess.players === "number" ? postProcess.players : 1;
	const waitMs = players <= 1 ? PEER_WAIT_MS.solo : PEER_WAIT_MS.multiplayer;
	const ready = await registry.waitForPeers(session, players, waitMs);
	const note = ready
		? `Server and ${players} client(s) are connected.`
		: `Gizmo inside the playtest hasn't connected after ${waitMs / 1000}s, so server and client calls will fail. Studio's output has its [Gizmo] warnings.`;
	// some clients join text blocks with nothing between them
	const last = rest.content[rest.content.length - 1];
	if (last?.type === "text") {
		return { ...rest, content: [...rest.content.slice(0, -1), { ...last, text: `${last.text} ${note}` }] };
	}
	return { ...rest, content: [...rest.content, { type: "text", text: note }] };
}

/**
 * Notes the new revision whenever the place moves, whether this call moved it or something
 * else did — either way, paths read before it may be stale. A plugin that never reports a
 * revision never sees this.
 */
function withRevisionNotice(result: ToolResult, session: Session): ToolResult {
	const { revision } = session;
	if (revision === undefined || revision === session.reportedRevision) return result;

	session.reportedRevision = revision;
	return {
		...result,
		content: [
			...result.content,
			{ type: "text", text: `[the place changed — now at revision ${revision}; earlier reads may be stale]` },
		],
	};
}


function advertise(exposed: ExposedTool): Tool {
	const { tool } = exposed;
	// Connection state stays out of the listing: clients cache it as a byte prefix, and a call to a
	// closed place already says so.
	const advertised: Tool = {
		name: exposed.exposedName,
		description: tool.description,
		inputSchema: withRetryKey(tool) as Tool["inputSchema"],
	};

	if (EAGER_TOOLS.has(tool.name)) advertised._meta = { "anthropic/alwaysLoad": true };
	if (tool.outputSchema) advertised.outputSchema = tool.outputSchema as Tool["outputSchema"];
	if (tool.example) (advertised as Tool & { example?: string }).example = tool.example;

	const annotations = toAnnotations(tool.tags);
	if (annotations) advertised.annotations = annotations;
	return advertised;
}

const REVISION_READS = new Set(["get_tree", "search_scripts", "count_lines", "lint_hotpaths"]);

function supportsRevisions(tool: ToolDefinition): boolean {
	return Boolean(tool.tags?.readOnly && tool.tags.idempotent && REVISION_READS.has(tool.name));
}

// Studio can change outside Gizmo. Validate the caller's cached text against a fresh read.
function validateRead(
	exposed: ExposedTool,
	args: Record<string, unknown>,
	previous: unknown,
	result: ToolResult,
): ToolResult {
	const [block] = result.content;
	if (result.isError || result.structuredContent || result.content.length !== 1 || block?.type !== "text") return result;
	if (block.text.length < 1024) return result;

	const keys = Object.keys(args).filter(key => key !== RETRY_KEY).sort();
	const query = keys.map(key => [key, args[key]]);
	const scope = [exposed.placeId, exposed.session?.sessionId, exposed.tool.name, query];
	const revision = createHash("sha256").update(JSON.stringify(scope)).update(block.text).digest("base64url").slice(0, 16);
	const text = previous === revision
		? `Unchanged (revision ${revision}). Omit ifRevision for the full result.`
		: `${block.text}\n[revision ${revision}]`;
	return { ...result, content: [{ type: "text", text }] };
}

/** An idempotent tool gets a retryKey argument for free — the server does the deduping. */
function withRetryKey(tool: ToolDefinition): Record<string, unknown> {
	if (!tool.tags?.idempotent) return tool.inputSchema;

	const properties = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
	const extras: Record<string, unknown> = { [RETRY_KEY]: { type: "string", description: RETRY_KEY_DESCRIPTION } };
	if (supportsRevisions(tool)) {
		extras.ifRevision = { type: "string", description: "Prior result revision. Recheck and return only a notice if unchanged." };
	}
	return { ...tool.inputSchema, properties: { ...properties, ...extras } };
}

function retryKeyFor(exposed: ExposedTool, args: Record<string, unknown>): string | undefined {
	if (!exposed.tool.tags?.idempotent) return undefined;

	const key = args[RETRY_KEY];
	if (typeof key !== "string" || key.length === 0) return undefined;
	return `${exposed.session?.sessionId}:${exposed.tool.name}:${key}`;
}

/** Our tag names drop MCP's "Hint" suffix; this puts it back on the way out. */
function toAnnotations(tags: ToolDefinition["tags"]): ToolAnnotations | undefined {
	if (!tags) return undefined;

	const annotations: ToolAnnotations = {};
	if (tags.title !== undefined) annotations.title = tags.title;
	if (tags.readOnly !== undefined) annotations.readOnlyHint = tags.readOnly;
	if (tags.destructive !== undefined) annotations.destructiveHint = tags.destructive;
	if (tags.idempotent !== undefined) annotations.idempotentHint = tags.idempotent;
	if (tags.external !== undefined) annotations.openWorldHint = tags.external;
	// `internal` is ours; MCP has no equivalent and these tools are never advertised anyway.
	return Object.keys(annotations).length > 0 ? annotations : undefined;
}

function capDirectResult(result: CallToolResult): CallToolResult {
	let changed = false;
	const content = (result.content ?? []).map((block) => {
		if (block.type !== "text" || block.text.length <= DEFAULT_MAX_RETURN_CHARS) return block;
		changed = true;
		return { ...block, text: defaultSpillStore.cap(block.text, DEFAULT_MAX_RETURN_CHARS).text };
	});
	return changed ? { ...result, content } : result;
}

function errorResult(text: string): CallToolResult {
	return { content: [{ type: "text", text }], isError: true };
}
