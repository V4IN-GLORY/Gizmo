import test from "node:test";
import assert from "node:assert/strict";
import { extendPlaytestTool, runPlaytestOnce } from "../dist/playtest-run.js";

test("extendPlaytestTool adds run action and fields without mutating input", () => {
	const original = {
		name: "playtest",
		description: "Starts or stops.",
		inputSchema: {
			type: "object",
			properties: {
				action: { type: "string", enum: ["start", "stop", "status"] },
				players: { type: "integer" },
			},
			required: ["action"],
		},
	};
	const extended = extendPlaytestTool(original);
	assert.deepEqual(original.inputSchema.properties.action.enum, ["start", "stop", "status"]);
	assert.deepEqual(extended.inputSchema.properties.action.enum, ["start", "stop", "status", "run"]);
	assert.ok(extended.inputSchema.properties.server);
	assert.ok(extended.inputSchema.properties.client);
	assert.ok(extended.inputSchema.properties.logs);
	assert.ok(extended.inputSchema.properties.waitUntil);
});

test("runPlaytestOnce starts, runs server/client + logs, and stops in one call", async () => {
	const calls = [];
	const service = {
		call: async (name, args) => {
			calls.push({ name, args });
			if (name.endsWith("playtest") && args.action === "start") {
				return { content: [{ type: "text", text: "Playtest started." }] };
			}
			if (name.endsWith("playtest") && args.action === "stop") {
				return { content: [{ type: "text", text: "Playtest stopped. Studio is back in Edit mode." }] };
			}
			if (name.endsWith("run_luau")) {
				return { content: [{ type: "text", text: `returned: ${args.context}` }] };
			}
			if (name.endsWith("get_logs")) {
				return { content: [{ type: "text", text: `log:${args.context}` }] };
			}
			throw new Error("unexpected " + name);
		},
	};

	const result = await runPlaytestOnce(service, "a__playtest", {
		action: "run",
		server: "return 1",
		client: "return 2",
		waitUntil: "return true",
		logs: true,
	});
	assert.equal(result.isError, undefined);
	assert.deepEqual(
		calls.map((c) => `${c.name}:${c.args.action ?? c.args.context}`),
		["a__playtest:start", "a__run_luau:server", "a__run_luau:client", "a__get_logs:server", "a__get_logs:client", "a__playtest:stop"],
	);
	const text = result.content[0].text;
	assert.match(text, /server:\nreturned: server/);
	assert.match(text, /client:\nreturned: client/);
	assert.match(text, /server_logs:\nlog:server/);
	assert.match(text, /client_logs:\nlog:client/);
	assert.match(text, /Playtest stopped\. Studio is back in Edit mode\./);
});

test("runPlaytestOnce always stops playtest even if server snippet throws", async () => {
	const actions = [];
	const service = {
		call: async (name, args) => {
			actions.push(`${name}:${args.action ?? args.context}`);
			if (name === "run_luau") throw new Error("boom");
			return { content: [{ type: "text", text: "ok" }] };
		},
	};
	await assert.rejects(() => runPlaytestOnce(service, "playtest", { action: "run", server: "error('boom')" }), /boom/);
	assert.deepEqual(actions, ["playtest:start", "run_luau:server", "playtest:stop"]);
});
