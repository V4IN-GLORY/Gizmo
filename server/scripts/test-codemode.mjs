// Automated 1:1 parity & security test suite for Gizmo Code Mode (QuickJS WASM).
// Run: node server/scripts/test-codemode.mjs

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { codeModeService } from "../dist/codemode/service.js";
import { clientTools } from "../dist/mcp.js";

const FAKE_PNG_B64 = Buffer.from("fake-png-binary-payload-1234567890").toString("base64");

function makeMockService(initialTools, handler) {
	let tools = initialTools;
	const listeners = new Set();
	return {
		list: async () => tools,
		call: async (name, args, onProgress) => handler(name, args, onProgress),
		onChanged: (l) => void listeners.add(l),
		offChanged: (l) => void listeners.delete(l),
		_setTools(next) {
			tools = next;
			for (const l of listeners) l();
		},
	};
}

async function runTests() {
	let passed = 0;
	const test = async (name, fn) => {
		try {
			await fn();
			passed += 1;
			console.log(`PASS: ${name}`);
		} catch (err) {
			console.error(`FAIL: ${name}`);
			throw err;
		}
	};

	const baseTools = [
		{ name: "gizmo_status", description: "Reports Gizmo server status.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
		{
			name: "get_tree",
			description: "List instances in the place. Supports depth and class filters.",
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string", description: "Root path" },
					depth: { type: "number", description: "Max depth" },
					retryKey: { type: "string", description: "Retry key" },
					ifRevision: { type: "string", description: "Conditional revision" },
				},
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
		},
		{
			name: "run_luau",
			description: "Run Luau in Studio. Supports gizmo.Rows, gizmo.Find.",
			inputSchema: {
				type: "object",
				properties: {
					code: { type: "string", description: "Luau source" },
					context: { type: "string", enum: ["plugin", "server", "client"], description: "Execution context" },
				},
				required: ["code"],
			},
		},
		{
			name: "screenshot_ui",
			description: "Capture a screenshot of a ScreenGui.",
			inputSchema: {
				type: "object",
				properties: { path: { type: "string" } },
				required: ["path"],
			},
		},
		{
			name: "apply_fix",
			description: "Write a fix to disk and Studio.",
			inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
			annotations: { destructiveHint: true },
		},
	];

	let callLog = [];
	const mock = makeMockService(baseTools, async (name, args, onProgress) => {
		callLog.push({ name, args });
		if (name === "gizmo_status") {
			return { content: [{ type: "text", text: "connected: Place1" }] };
		}
		if (name === "get_tree") {
			return {
				content: [{ type: "text", text: JSON.stringify({ root: args.path ?? "game", count: 42 }) }],
				structuredContent: { root: args.path ?? "game", count: 42 },
			};
		}
		if (name === "run_luau") {
			if (args.code === "boom") {
				return { content: [{ type: "text", text: "Luau error: nil index" }], isError: true };
			}
			if (args.code === "progress") {
				onProgress?.({ progress: 1, total: 2, message: "halfway" });
				await new Promise((r) => setTimeout(r, 30));
				onProgress?.({ progress: 2, total: 2, message: "done" });
			}
			return {
				content: [
					{ type: "text", text: JSON.stringify({ ran: args.code, context: args.context ?? "plugin" }) },
					{ type: "text", text: "[the place changed — now at revision 7; earlier reads may be stale]" },
				],
			};
		}
		if (name === "screenshot_ui") {
			return {
				content: [
					{ type: "text", text: "[wrote the image to /tmp/ui.png]" },
					{ type: "image", data: FAKE_PNG_B64, mimeType: "image/png" },
				],
			};
		}
		return { content: [{ type: "text", text: `unknown ${name}` }], isError: true };
	});

	const svc = codeModeService(mock, { disabledTools: new Set(["apply_fix"]), timeoutMs: 1500 });

	await test("exposes 1 meta-tool (execute) with folded gizmo.help and hides disabled tools", async () => {
		const tools = await svc.list();
		assert.deepEqual(
			tools.map((t) => t.name),
			["execute"],
		);
		assert.ok(tools[0].description.includes("help("));
		assert.ok(tools[0].description.includes("get_tree("));
		assert.ok(tools[0].description.includes("run_luau("));
		assert.ok(!tools[0].description.includes("apply_fix"));
		assert.equal(tools[0]._meta?.["anthropic/alwaysLoad"], true);
	});

	await test("gizmo.help() inside execute returns full parameter docs and blocks disabled tools", async () => {
		const res = await svc.call("execute", {
			code: `
				const docs = await gizmo.help("run_luau");
				const blocked = await gizmo.help("apply_fix");
				return { docs: docs.text, blocked: blocked.text };
			`,
		});
		assert.equal(res.isError, undefined, res.content?.[0]?.text);
		assert.ok(res.content[0].text.includes("## gizmo.run_luau"));
		assert.ok(res.content[0].text.includes("context (Ctx, opt)"));
		assert.ok(res.content[0].text.includes('No tool named \\"apply_fix\\"'));
	});

	await test("payload deduplication omits duplicate text/structuredContent when JSON data is parsed", async () => {
		const res = await svc.call("execute", {
			code: `
				const tree = await gizmo.get_tree({ path: "Workspace" });
				return { keys: Object.keys(tree).sort(), count: tree.data.count };
			`,
		});
		assert.equal(res.isError, undefined);
		assert.ok(res.content[0].text.includes('"keys":["data"]'));
		assert.ok(res.content[0].text.includes('"count":42'));
	});

	await test("hybrid mode exposes execute alongside direct core tools", async () => {
		const hybridSvc = codeModeService(mock, { hybrid: true, disabledTools: new Set(["apply_fix"]) });
		const tools = await hybridSvc.list();
		assert.deepEqual(
			tools.map((t) => t.name),
			["execute", "run_luau"],
		);
		const direct = await hybridSvc.call("run_luau", { code: "hello" });
		assert.equal(direct.isError, undefined);
		assert.ok(direct.content[0].text.includes('"ran":"hello"'));
	});

	await test("execute chains async calls, Promise.all, TS syntax, console.log, and deduplicates revision notices", async () => {
		callLog = [];
		const res = await svc.call("execute", {
			code: `
				const [tree, a, b]: [any, any, any] = await Promise.all([
					gizmo.get_tree({ path: "Workspace", depth: 2 }),
					gizmo.run_luau({ code: "step1" }),
					gizmo.run_luau({ code: "step2", context: "server" }),
				]);
				const status = await gizmo.status();
				console.log("count is", tree.data.count);
				return { count: tree.data.count, a: a.data.ran, b: b.data.context, status: status.text };
			`,
		});
		assert.equal(res.isError, undefined, res.content?.[0]?.text);
		const text = res.content[0].text;
		assert.ok(text.includes("[console]\ncount is 42"));
		assert.ok(text.includes('"count":42'));
		assert.ok(text.includes('"a":"step1"'));
		assert.ok(text.includes('"b":"server"'));
		assert.ok(text.includes('"status":"connected: Place1"'));
		// Revision notice appeared twice internally, must appear only once in final output
		const noticeMatches = text.match(/now at revision 7/g) ?? [];
		assert.equal(noticeMatches.length, 1);
	});

	await test("ImageContent side-channel bubbles PNG natively without exposing base64 to JS", async () => {
		const res = await svc.call("execute", {
			code: `
				const shot = await gizmo.screenshot_ui({ path: "StarterGui.HUD" });
				return { image: shot.images[0], imageCount: shot.images.length, hasBase64: JSON.stringify(shot).includes("${FAKE_PNG_B64.slice(0, 12)}") };
			`,
		});
		assert.equal(res.isError, undefined);
		assert.equal(res.content.length, 2);
		assert.equal(res.content[0].type, "text");
		assert.ok(res.content[0].text.includes('"imageCount":1'));
		assert.ok(res.content[0].text.includes('"hasBase64":false'));
		assert.equal(res.content[1].type, "image");
		assert.equal(res.content[1].data, FAKE_PNG_B64);
		assert.equal(res.content[1].mimeType, "image/png");
	});

	await test("disabled tools cannot be invoked inside execute", async () => {
		const res = await svc.call("execute", { code: `return await gizmo.apply_fix({ path: "foo" });` });
		assert.equal(res.isError, true);
		assert.ok(res.content[0].text.includes('Tool "apply_fix" is disabled'));
	});

	await test("inner tool isError throws inside QuickJS and is catchable", async () => {
		const res = await svc.call("execute", {
			code: `
				try {
					await gizmo.run_luau({ code: "boom" });
					return { caught: false };
				} catch (err) {
					return { caught: true, msg: err.message };
				}
			`,
		});
		assert.equal(res.isError, undefined);
		assert.ok(res.content[0].text.includes('"caught":true'));
		assert.ok(res.content[0].text.includes("nil index"));
	});

	await test("progress notifications forward with tool prefix", async () => {
		const updates = [];
		const res = await svc.call(
			"execute",
			{ code: `return (await gizmo.run_luau({ code: "progress" })).data;` },
			(u) => updates.push(u),
		);
		assert.equal(res.isError, undefined);
		assert.equal(updates.length, 2);
		assert.equal(updates[0].message, "[run_luau] halfway");
		assert.equal(updates[1].message, "[run_luau] done");
	});

	await test("QuickJS WASM sandbox blocks host globals and kills infinite loops", async () => {
		const probe = await svc.call("execute", {
			code: `return { process: typeof process, require: typeof require, fetch: typeof fetch };`,
		});
		assert.equal(probe.isError, undefined);
		assert.ok(probe.content[0].text.includes('"process":"undefined"'));
		assert.ok(probe.content[0].text.includes('"require":"undefined"'));
		assert.ok(probe.content[0].text.includes('"fetch":"undefined"'));

		const loop = await svc.call("execute", { code: `while (true) {}` });
		assert.equal(loop.isError, true);
		assert.ok(loop.content[0].text.includes("timed out"));
	});

	await test("multi-place sessions stay O(1) in tools/list and route via gizmo.place()", async () => {
		const multiTools = [
			{ name: "gizmo_status", description: "Status", inputSchema: { type: "object", properties: {} } },
			{ name: "PlaceA__get_tree", description: "Tree", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
			{ name: "PlaceB__get_tree", description: "Tree", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
		];
		const multiMock = makeMockService(multiTools, async (name, args) => ({
			content: [{ type: "text", text: JSON.stringify({ target: name, path: args.path }) }],
		}));
		const multiSvc = codeModeService(multiMock);
		const listed = await multiSvc.list();
		assert.ok(listed[0].description.includes("PlaceA, PlaceB"));

		const res = await multiSvc.call("execute", {
			code: `
				const places = gizmo.places();
				const a = await gizmo.place("PlaceA").get_tree({ path: "Workspace" });
				const b = await gizmo.place("PlaceB").get_tree({ path: "Lighting" });
				return { places, a: a.data, b: b.data };
			`,
		});
		assert.equal(res.isError, undefined, res.content?.[0]?.text);
		assert.ok(res.content[0].text.includes('"target":"PlaceA__get_tree"'));
		assert.ok(res.content[0].text.includes('"target":"PlaceB__get_tree"'));
	});

	// Real manifest size comparison against ~/.gizmo/tools.json
	const manifestPath = join(homedir(), ".gizmo", "tools.json");
	if (existsSync(manifestPath)) {
		const raw = JSON.parse(readFileSync(manifestPath, "utf8"));
		const entry = raw["82098752790640"] ?? Object.values(raw).find((e) => e.tools?.length > 5);
		if (entry?.tools) {
			const classicTools = clientTools([
				{ name: "gizmo_status", description: "Status", inputSchema: { type: "object", properties: {} } },
				...entry.tools.filter((t) => !t.tags?.internal),
			]);
			const classicBytes = JSON.stringify(classicTools).length;
			const cmSvc = codeModeService(makeMockService(classicTools, async () => ({ content: [] })));
			const cmTools = await cmSvc.list();
			const cmBytes = JSON.stringify(cmTools).length;
			const pct = (((classicBytes - cmBytes) / classicBytes) * 100).toFixed(1);
			console.log(
				`\n[Size Check on real Place1 manifest (${classicTools.length} classic tools -> ${cmTools.length} Code Mode tools)]`,
			);
			console.log(`  Classic tools/list:   ${classicBytes} bytes (~${Math.round(classicBytes / 4)} tokens)`);
			console.log(`  Code Mode tools/list: ${cmBytes} bytes (~${Math.round(cmBytes / 4)} tokens)`);
			console.log(`  Reduction:            -${pct}%`);
		}
	}

	console.log(`\nAll ${passed} Code Mode parity tests passed.`);
}

runTests().catch((err) => {
	console.error(err);
	process.exit(1);
});
