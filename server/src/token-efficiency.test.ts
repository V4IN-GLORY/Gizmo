import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ToolService } from "./mcp.js";
import { codeModeService } from "./codemode/service.js";
import { buildCompactDeclaration, searchCatalog } from "./codemode/schema-to-ts.js";
import { LibStore } from "./libs.js";
import { SpillStore } from "./spill.js";

function tempDir(prefix: string): string {
	return mkdtempSync(join(tmpdir(), prefix));
}

describe("SpillStore", () => {
	it("clips oversized text, reads slices via offset, greps lines, and evicts past maxEntries", () => {
		const dir = tempDir("gizmo-spill-");
		try {
			const store = new SpillStore(dir, 20);
			const big = Array.from({ length: 1000 }, (_, i) => `line-${i + 1}: ${"x".repeat(45)}`).join("\n");
			assert.ok(big.length > 50_000);

			const capped = store.cap(big, 8_000);
			assert.equal(capped.truncated, true);
			assert.ok(capped.spillId);
			assert.ok(capped.text.includes(`gizmo.out("${capped.spillId}",{offset:8000})`));

			const slice = store.read(capped.spillId!, { offset: 8_000, limit: 200 });
			assert.equal(slice.ok, true);
			assert.ok(slice.text.startsWith(big.slice(8_000, 8_100)));

			const grepped = store.read(capped.spillId!, { grep: "line-999" });
			assert.equal(grepped.ok, true);
			assert.ok(grepped.text.includes("999: line-999:"));

			// Write 21 spills total -> oldest (r1) evicted, 20 kept
			for (let i = 0; i < 20; i++) store.write(`payload-${i}`);
			assert.equal(store.list().length, 20);
			assert.equal(store.read("r1").ok, false);
			assert.equal(store.read("r21").ok, true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("LibStore", () => {
	it("persists per place, diffs per session, recompiles on hash change, and evicts by count", () => {
		const dir = tempDir("gizmo-libs-");
		try {
			const store = new LibStore(dir, 3, 1024);
			const saved = store.set("place1", "Kit", "return { A = 1 }", ["A"]);
			assert.equal(saved.name, "Kit");
			assert.deepEqual(saved.exports, ["A"]);

			// Reload from disk in a fresh LibStore instance
			const reloaded = new LibStore(dir, 3, 1024);
			const list = reloaded.list("place1");
			assert.equal(list.length, 1);
			assert.equal(list[0]!.hash, saved.hash);
			assert.deepEqual(list[0]!.exports, ["A"]);

			// Session shipping delta
			const shipped = new Map<string, string>();
			const d1 = reloaded.diffForSession("place1", shipped);
			assert.ok(d1.toShip?.Kit);
			reloaded.markShipped(shipped, d1);

			// Unchanged -> nothing to ship
			const d2 = reloaded.diffForSession("place1", shipped);
			assert.equal(d2.toShip, undefined);
			assert.equal(d2.toDelete, undefined);

			// Update source -> new hash shipped
			reloaded.set("place1", "Kit", "return { A = 2, B = 3 }", ["A", "B"]);
			const d3 = reloaded.diffForSession("place1", shipped);
			assert.ok(d3.toShip?.Kit);
			reloaded.markShipped(shipped, d3);

			// LRU eviction past 3 libs
			reloaded.set("place1", "Two", "return {}", []);
			reloaded.set("place1", "Three", "return {}", []);
			reloaded.set("place1", "Four", "return {}", []);
			assert.equal(reloaded.list("place1").length, 3);
			assert.equal(reloaded.list("place1").some((l) => l.name === "Kit"), false);

			// Invalid name rejected
			assert.throws(() => reloaded.set("place1", "bad_name", "return {}", []));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("codeModeService token efficiency", () => {
	function makeFakeInner(onCall: (name: string, args: Record<string, unknown>) => CallToolResult): ToolService {
		const tools: Tool[] = [
			{
				name: "run_luau",
				description: "Runs Luau in Studio. " + "Detailed docs ".repeat(100),
				inputSchema: {
					type: "object",
					properties: {
						code: { type: "string", description: "Luau body." },
						format: { type: "string", enum: ["text", "json"], description: "Output format." },
					},
					required: ["code"],
				},
			},
			{
				name: "screenshot_ui",
				description: "Captures a UI PNG.",
				inputSchema: { type: "object", properties: {} },
			},
		];
		return {
			list: () => tools,
			call: async (name, args) => onCall(name, args),
			onChanged: () => {},
			offChanged: () => {},
		};
	}

	it("supports `luau` string without `code`, preserves quotes/backticks/newlines, and defaults format:'json'", async () => {
		const dir = tempDir("gizmo-cm-");
		try {
			const seen: { name: string; args: Record<string, unknown> }[] = [];
			const inner = makeFakeInner((name, args) => {
				seen.push({ name, args });
				return {
					content: [{ type: "text", text: "ok" }],
					structuredContent: { ok: true, value: { echoed: args.code }, logs: [] },
				};
			});
			const svc = codeModeService(inner, { spillStore: new SpillStore(dir) });
			const trickyLuau = 'local s = `hi "quoted" \\\\ ${1}`\nreturn s';
			const res = await svc.call("execute", { luau: trickyLuau });
			assert.equal(res.isError, undefined);
			assert.equal(seen.length, 1);
			assert.equal(seen[0]!.name, "run_luau");
			assert.equal(seen[0]!.args.code, trickyLuau);
			assert.equal(seen[0]!.args.format, "json");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("freezes `luau` map inside JS and attaches images only when returned (and never on error)", async () => {
		const dir = tempDir("gizmo-cm-img-");
		try {
			const inner = makeFakeInner((name) => {
				if (name === "screenshot_ui") {
					return {
						content: [
							{ type: "text", text: "captured" },
							{ type: "image", data: Buffer.from("fake-png").toString("base64"), mimeType: "image/png" },
						],
					};
				}
				return { content: [{ type: "text", text: "ok" }] };
			});
			const svc = codeModeService(inner, { spillStore: new SpillStore(dir) });

			// Unreturned image is NOT attached
			const r1 = await svc.call("execute", {
				luau: { A: "return 1" },
				code: "const shot = await gizmo.screenshot_ui(); return { frozen: Object.isFrozen(luau), src: luau.A, gotImg: shot.images.length };",
			});
			assert.equal(r1.isError, undefined);
			assert.equal(r1.content.filter((b) => b.type === "image").length, 0);
			const t1 = r1.content[0]?.type === "text" ? r1.content[0].text : "";
			assert.ok(t1.includes('"frozen":true'));

			// Returned image IS attached
			const r2 = await svc.call("execute", {
				code: "return await gizmo.screenshot_ui();",
			});
			assert.equal(r2.content.filter((b) => b.type === "image").length, 1);

			// Error attaches ZERO images
			const r3 = await svc.call("execute", {
				code: 'await gizmo.screenshot_ui(); throw new Error("boom");',
			});
			assert.equal(r3.isError, true);
			assert.equal(r3.content.filter((b) => b.type === "image").length, 0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("keeps default help concise (<= 800 chars) and exposes full help with full:true", () => {
		const tools: Tool[] = [
			{
				name: "run_luau",
				description: "Runs Luau in Studio. " + "Long documentation text. ".repeat(80),
				inputSchema: {
					type: "object",
					properties: {
						code: { type: "string", description: "Luau source." },
					},
					required: ["code"],
				},
			},
		];
		const concise = searchCatalog(tools, undefined, "run_luau", false);
		const full = searchCatalog(tools, undefined, "run_luau", true);
		assert.ok(concise.length <= 800, `concise help was ${concise.length} chars`);
		assert.ok(full.length > concise.length);

		const dts = buildCompactDeclaration(tools);
		assert.ok(dts.includes("gizmo.lib.<Name>"));
		assert.ok(dts.includes("out(id"));
	});

	it("suppresses tools/list_changed when execute bytes are unchanged and emits when they shift", async () => {
		const listeners = new Set<() => void>();
		let tools: Tool[] = [
			{
				name: "run_luau",
				description: "Runs Luau in Studio.",
				inputSchema: { type: "object", properties: { code: { type: "string" } }, required: ["code"] },
			},
			{ name: "query", description: "Query Studio.", inputSchema: { type: "object", properties: {} } },
			{ name: "playtest", description: "Run playtest.", inputSchema: { type: "object", properties: {} } },
			{ name: "define", description: "Define lib.", inputSchema: { type: "object", properties: {} } },
			{ name: "libs", description: "List libs.", inputSchema: { type: "object", properties: {} } },
			{
				name: "get_tree",
				description: "First version of specialized tool docs.",
				inputSchema: { type: "object", properties: {} },
			},
		];
		const inner: ToolService = {
			list: () => tools,
			call: async () => ({ content: [{ type: "text", text: "ok" }] }),
			onChanged: (fn) => void listeners.add(fn),
			offChanged: (fn) => void listeners.delete(fn),
		};
		const emitInnerChanged = () => {
			for (const fn of listeners) fn();
		};

		const svc = codeModeService(inner);
		let emitted = 0;
		svc.onChanged(() => {
			emitted += 1;
		});

		// Before the first list(), inner changes should not emit premature notifications.
		emitInnerChanged();
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(emitted, 0);

		await svc.list();

		// Changing an inner specialized tool's description does not alter execute's compact bytes.
		tools = tools.map((t) =>
			t.name === "get_tree" ? { ...t, description: "Updated specialized tool docs that stay behind gizmo.help." } : t,
		);
		emitInnerChanged();
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(emitted, 0);

		// Adding a new specialized tool shifts execute's name index, so list_changed MUST fire.
		tools = [
			...tools,
			{ name: "audit_ui", description: "Audits UI.", inputSchema: { type: "object", properties: {} } },
		];
		emitInnerChanged();
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(emitted, 1);
	});
});
