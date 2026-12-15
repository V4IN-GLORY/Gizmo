import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { localService } from "../dist/mcp.js";

function fixture() {
	const tool = {
		name: "search_scripts", description: "test",
		inputSchema: { type: "object", properties: {} },
		tags: { readOnly: true, idempotent: true },
	};
	const state = { text: "source".repeat(200), error: false, reads: 0 };
	const session = {
		isOpen: true, sessionId: "first",
		async call(name, args) {
			assert.equal(name, tool.name);
			assert.ok(!("ifRevision" in args));
			state.reads++;
			return { content: [{ type: "text", text: state.text }], isError: state.error };
		},
	};
	const exposed = { tool, placeId: "place", session, exposedName: tool.name };
	const registry = Object.assign(new EventEmitter(), { resolve: () => exposed, list: () => [exposed] });
	const service = localService(registry);
	const read = async args => (await service.call(tool.name, args)).content[0].text;
	return { state, tool, session, service, read };
}

test("a conditional read checks Studio again and cannot reuse another query or session", async () => {
	const { state, session, read } = fixture();
	const query = { pattern: "print", root: "Workspace" };
	const full = await read({ ...query, retryKey: "retry" });
	const revision = full.match(/\[revision ([\w-]+)\]$/)[1];
	assert.ok(full.startsWith(state.text));
	const conditional = { root: query.root, pattern: query.pattern, ifRevision: revision, retryKey: "retry" };
	assert.match(await read(conditional), /^Unchanged/);
	assert.equal(state.reads, 2);
	assert.equal(await read(query), full);
	assert.ok((await read({ ...conditional, root: "ServerStorage" })).startsWith(state.text));
	session.sessionId = "second";
	assert.ok((await read(conditional)).startsWith(state.text));
	session.sessionId = "first";
	state.text += " changed";
	assert.ok((await read(conditional)).startsWith(state.text));
	state.error = true;
	assert.equal(await read(conditional), state.text);
	state.error = false;
	state.text = "short";
	assert.equal(await read(conditional), "short");
});

test("only eligible read-only schemas expose ifRevision", async () => {
	const { service, tool } = fixture();
	const hasRevision = async () => Boolean((await service.list()).find((listed) => listed.name === "search_scripts").inputSchema.properties.ifRevision);
	assert.equal(await hasRevision(), true);
	tool.tags.readOnly = false;
	assert.equal(await hasRevision(), false);
	tool.tags.readOnly = true;
	for (const name of ["run_luau", "get_logs", "playtest", "run_timeline"]) {
		tool.name = name;
		assert.equal(await hasRevision(), false);
	}
});
