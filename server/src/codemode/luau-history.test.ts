import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolService } from "../mcp.js";
import { codeModeService } from "./service.js";

function makeService() {
	const ran: unknown[] = [];
	const inner: ToolService = {
		list: () => [{ name: "run_luau", description: "Runs Luau.", inputSchema: { type: "object", properties: { code: { type: "string" } } } }],
		call: async (_name, args) => {
			ran.push(args.code);
			return { content: [{ type: "text", text: "ok" }] };
		},
		onChanged: () => {},
		offChanged: () => {},
	};
	const service = codeModeService(inner);
	const execute = async (args: Record<string, unknown>) => {
		const result = await service.call("execute", args);
		const first = result.content[0];
		return { isError: result.isError === true, text: first?.type === "text" ? first.text : "" };
	};
	return { ran, execute };
}

describe("execute edits", () => {
	it("reruns a long script with only the fix sent, skipping newer unrelated scripts", async () => {
		const { ran, execute } = makeService();
		await execute({ luau: "local w = 4\nwall(w)" });
		await execute({ luau: "return #workspace:GetChildren()" });
		await execute({ edits: [{ old: "w = 4", new: "w = $& 8" }] });
		await execute({ edits: [{ old: "wall(w)", new: "wall(w, 2)" }] });
		assert.equal(ran[2], "local w = $& 8\nwall(w)");
		assert.equal(ran[3], "local w = $& 8\nwall(w, 2)");
	});

	it("reuses the earlier `code`, patches the right source in a map, and lets `code` be replaced", async () => {
		const { ran, execute } = makeService();
		await execute({ luau: { kit: "K1", build: "B1" }, code: "await gizmo.run_luau({code: luau.kit + luau.build})" });
		await execute({ edits: [{ old: "B1", new: "B2" }] });
		await execute({ edits: [{ old: "K1", new: "K2" }], code: "await gizmo.run_luau({code: luau.kit})" });
		assert.deepEqual(ran, ["K1B1", "K1B2", "K2"]);
	});

	it("runs nothing and says why when an edit doesn't fit", async () => {
		const { ran, execute } = makeService();
		assert.match((await execute({ edits: [{ old: "a", new: "b" }] })).text, /no `luau` has been sent/);
		await execute({ luau: "aa b" });
		assert.match((await execute({ edits: [{ old: "a", new: "c" }] })).text, /matches 2 places/);
		assert.match((await execute({ edits: [{ old: "b", new: "x" }, { old: "zzz", new: "c" }] })).text, /edits\[1\].*not found/);
		assert.equal((await execute({ edits: [] })).isError, true);
		assert.equal((await execute({ edits: [{ old: "b", new: "x" }], luau: "y" })).isError, true);
		assert.deepEqual(ran, ["aa b"]);
		await execute({ edits: [{ old: "b", new: "c" }] });
		assert.equal(ran[1], "aa c");
	});
});
