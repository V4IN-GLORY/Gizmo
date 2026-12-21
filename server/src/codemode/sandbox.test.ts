import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runPlaytestOnce } from "../playtest-run.js";
import { withErrorHint } from "./error-hints.js";
import { QuickJsExecutor } from "./executor.js";

function run(code: string, timeoutMs = 5_000) {
	return new QuickJsExecutor().execute(code, { timeoutMs, places: [], invoke: async () => ({}) });
}

describe("sandbox timers", () => {
	it("waits, passes args, and fires in delay order", async () => {
		const startedAt = Date.now();
		const result = await run(`
			const order = [];
			setTimeout((name) => order.push(name), 60, "late");
			setTimeout((name) => order.push(name), 10, "early");
			await new Promise((resolve) => setTimeout(resolve, 120));
			return order;`);
		assert.equal(result.error, undefined);
		assert.deepEqual(result.value, ["early", "late"]);
		assert.ok(Date.now() - startedAt >= 110);
	});

	it("clearTimeout cancels, and a throwing callback is logged without ending the script", async () => {
		const result = await run(`
			let fired = false;
			clearTimeout(setTimeout(() => { fired = true; }, 5));
			setTimeout(() => { throw new Error("boom"); }, 5);
			await new Promise((resolve) => setTimeout(resolve, 40));
			return fired;`);
		assert.equal(result.value, false);
		assert.ok(result.logs.some((line) => line.includes("boom")));
	});

	it("drops leftover timers on return and still enforces the deadline", async () => {
		const leftover = await run("setTimeout(() => {}, 30); return 1;");
		assert.equal(leftover.value, 1);
		await new Promise((resolve) => setTimeout(resolve, 60));

		const tooLong = await run("await new Promise((resolve) => setTimeout(resolve, 60000));", 100);
		assert.match(tooLong.error ?? "", /timed out after 100ms/);
	});
});

describe("withErrorHint", () => {
	it("explains known failures once and leaves others alone", () => {
		const hung = withErrorHint("server:\nerror: the snippet was still running after 20s and was cancelled");
		assert.match(hung, /^hint: .*GetPlayers/);
		assert.equal(withErrorHint(hung), hung);
		assert.match(withErrorHint("error: waitUntil: Requested module experienced an error while loading"), /must start with `return`/);
		assert.equal(withErrorHint("TypeError: not a function"), "TypeError: not a function");
	});

	it("ignores the same text inside unrelated Studio logs", () => {
		const noise = "error: nope\n18:42:34 [error] Requested module experienced an error while loading";
		assert.equal(withErrorHint(noise), noise);
	});

	it("matches the sandbox's real undefined-variable error", async () => {
		const result = await run("return workspace.Name;");
		assert.match(withErrorHint(result.error ?? ""), /^hint: That is Luau/);
	});

	it("nudges common Code Mode mistakes from real QuickJS errors", async () => {
		const luauSyntax = "local x = 1\nreturn x";
		const syntaxRes = await run(luauSyntax);
		assert.match(withErrorHint(syntaxRes.error ?? "", { code: luauSyntax }), /^hint: That looks like Luau/);

		const unprefixed = await run("return await run_luau({ code: 'return 1' });");
		assert.match(
			withErrorHint(unprefixed.error ?? "", { tools: ["run_luau", "query"] }),
			/^hint: Tools live on `gizmo`: call `await gizmo\.run_luau\(\.\.\.\)`/,
		);

		const camelUnprefixed = await run("return await runLuau({ code: 'return 1' });");
		assert.match(
			withErrorHint(camelUnprefixed.error ?? "", { tools: ["run_luau"] }),
			/^hint: Tools live on `gizmo`: call `await gizmo\.run_luau\(\.\.\.\)`/,
		);

		const missingLuau = await run("return await gizmo.run_luau({ code: luau });");
		assert.match(withErrorHint(missingLuau.error ?? ""), /^hint: `luau` is only defined/);

		const esmCode = "import fs from 'fs';\nreturn 1;";
		const esmRes = await run(esmCode);
		assert.match(withErrorHint(esmRes.error ?? "", { code: esmCode }), /^hint: `code` runs inside an async function body/);

		const unawaitedCode = "const res = gizmo.run_luau({ code: 'return 1' }); return res.data.value;";
		const unawaitedRes = await run(unawaitedCode);
		assert.match(withErrorHint(unawaitedRes.error ?? "", { code: unawaitedCode }), /^hint: Every `gizmo\.\*` call is async/);

		const jsonParseCode = "const res = await gizmo.run_luau({ code: 'return 1' }); return JSON.parse(res);";
		const jsonParseRes = await run(jsonParseCode);
		assert.match(withErrorHint(jsonParseRes.error ?? "", { code: jsonParseCode }), /^hint: Every `gizmo\.\*` call already parses JSON/);

		const nonObjArg = await run("return await gizmo.run_luau('return 1');");
		assert.match(nonObjArg.error ?? "", /takes a single options object, not a string/);

		assert.match(
			withErrorHint("missing required field: code", { toolName: "run_luau" }),
			/^hint: Call `await gizmo\.help\("run_luau"\)`/,
		);
	});
});

describe("playtest run timeout", () => {
	async function callsFor(args: Record<string, unknown>) {
		const calls: { name: string; args: Record<string, unknown> }[] = [];
		const service = {
			call: async (name: string, callArgs: Record<string, unknown>): Promise<CallToolResult> => {
				calls.push({ name, args: callArgs });
				return { content: [{ type: "text", text: "ok" }] };
			},
		};
		let progressCount = 0;
		const result = await runPlaytestOnce(service, "playtest", { server: "return 1", client: "return 1", ...args }, () => progressCount++);
		return { calls, result, progressCount };
	}

	it("gives both snippets 20s by default, or what was asked, and reports each step", async () => {
		const normal = await callsFor({});
		assert.deepEqual(normal.calls.filter((c) => c.name === "run_luau").map((c) => c.args.timeoutSeconds), [20, 20]);
		assert.equal(normal.progressCount, 3);
		const custom = await callsFor({ timeoutSeconds: 45 });
		assert.deepEqual(custom.calls.filter((c) => c.name === "run_luau").map((c) => c.args.timeoutSeconds), [45, 45]);
	});

	it("rejects a bad limit before starting a playtest", async () => {
		for (const timeoutSeconds of [0, 61, Number.NaN, "20"]) {
			const { calls, result } = await callsFor({ timeoutSeconds });
			assert.equal(result.isError, true);
			assert.equal(calls.length, 0);
		}
	});
});
