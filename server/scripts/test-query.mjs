import test from "node:test";
import assert from "node:assert/strict";
import { queryCode, queryTool } from "../dist/query.js";

test("query plans only read requested fields and count without projecting rows", () => {
	const rows = queryCode({ roots: ["Workspace", "Lighting"], scope: "self", fields: ["Name"] });
	assert.match(rows, /gizmo.Rows\(selected, \{"Name"\}\)/);
	assert.match(rows, /total <= 60/);
	assert.match(rows, /seen\[instance\]/);
	const counts = queryCode({ root: "Workspace", scope: "children", class: "Part", count: true });
	assert.match(counts, /root:GetChildren/);
	assert.match(counts, /IsA\("Part"\)/);
	assert.doesNotMatch(counts, /gizmo.Rows/);
	assert.equal(queryTool("query").annotations.readOnlyHint, true);
});

test("invalid query shapes fail before calling Studio", () => {
	for (const args of [{ code: "" }, { fields: [] }, { scope: "all" }, { count: 1 }, { root: "a", roots: ["b"] },
		{ count: true, fields: ["path"] }, { exclude: ["a\nb"] }, { class: {} }, { roots: Array(33).fill("a") }]) {
		assert.throws(() => queryCode(args));
	}
});

test("paths, fields and class names stay quoted as Luau strings", () => {
	const value = 'Space " \\ Ω';
	const plan = queryCode({ root: value, fields: [value], class: value, exclude: [value] });
	assert.equal(plan.split(JSON.stringify(value)).length - 1, 4);
});

for (const mode of [undefined, "baseline", "helpers", "query", "defer"]) {
	test("client tool availability and place routing in " + (mode ?? "default"), async () => {
		if (mode === undefined) delete process.env.GIZMO_QUERY_MODE;
		else process.env.GIZMO_QUERY_MODE = mode;
		const effective = mode ?? "query";
		const { clientTools } = await import("../dist/mcp.js?mode=" + (mode ?? "default"));
		const input = ["run_luau", "a__run_luau", "b__run_luau"].map(name => ({
			name, description: name.startsWith("b__") ? "older plugin" : "gizmo.Rows",
			inputSchema: { type: "object" }, _meta: { "anthropic/alwaysLoad": true }
		}));
		const tools = clientTools(input);
		const queries = effective === "query" || effective === "defer";
		assert.deepEqual(tools.filter(t => t.name.endsWith("query")).map(t => t.name), queries ? ["query", "a__query"] : []);
		assert.equal(!!tools.find(t => t.name === "run_luau")._meta["anthropic/alwaysLoad"], effective !== "defer");
		assert.equal(input[0]._meta["anthropic/alwaysLoad"], true);
		assert.equal(tools.at(-1), input.at(-1));
		assert.equal(clientTools([...input, queryTool("query")]).filter(t => t.name === "query").length, 1);
	});
}
