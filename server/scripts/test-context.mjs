import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { config } from "../dist/config.js";
import { loadOrCreateToken } from "../dist/auth.js";
import { Session } from "../dist/bridge/session.js";
import { SessionRegistry } from "../dist/bridge/registry.js";
import { startBridge } from "../dist/bridge/server.js";
import { localService } from "../dist/mcp.js";
import { PROTOCOL_VERSION } from "../dist/protocol.js";

function editSession(id, messages) {
	const socket = { readyState: 1, OPEN: 1, send: raw => messages.push(JSON.parse(raw)) };
	const tools = ["run_luau", "playtest", "get_logs", "run_timeline", "search_scripts", "profile_scripts"].map(name => ({
		name, description: name, inputSchema: { type: "object", properties: { code: { type: "string" } } },
	}));
	return new Session(socket, id, id, id, tools);
}

test("loading hints preserve tool schemas and place routing", async () => {
	const registry = new SessionRegistry({ record() {}, all: () => new Map() });
	for (const id of ["first", "second"]) registry.add(editSession(id, []));
	const list = await localService(registry).list();
	for (const id of ["first", "second"]) {
		const eager = list.find(tool => tool.name === id + "__run_luau");
		const specialist = list.find(tool => tool.name === id + "__profile_scripts");
		assert.equal(eager._meta["anthropic/alwaysLoad"], true);
		const upfront = list.filter(tool => tool.name.startsWith(id + "__") && tool._meta?.["anthropic/alwaysLoad"]);
		assert.deepEqual(upfront.map(tool => tool.name).sort(), [id + "__playtest", id + "__run_luau"]);
		assert.equal(list.filter(tool => tool.name.startsWith(id + "__")).length, 6);
		assert.equal(specialist._meta?.["anthropic/alwaysLoad"], undefined);
		assert.deepEqual(specialist.inputSchema, eager.inputSchema);
		assert.equal(registry.resolve(specialist.name).session.sessionId, id);
	}
});

test("the listing keeps its bytes while a remembered place disconnects and returns", async t => {
	const previous = config.listOfflineTools;
	config.listOfflineTools = true;
	t.after(() => { config.listOfflineTools = previous; });
	const entries = new Map();
	const manifest = {
		record: (placeId, placeName, tools) => entries.set(placeId, { placeName, tools, updatedAt: "" }),
		all: () => entries,
	};
	const registry = new SessionRegistry(manifest);
	const service = localService(registry);
	const first = editSession("place", []);
	registry.add(first);
	const online = JSON.stringify(await service.list());
	let changes = 0;
	registry.on("changed", () => changes++);

	registry.remove(first);
	assert.equal(JSON.stringify(await service.list()), online);
	registry.add(editSession("place", []));
	assert.equal(JSON.stringify(await service.list()), online);
	assert.equal(changes, 0);
});

test("timeline notifications stay in one place and reach each solo peer once", { timeout: 5000 }, async t => {
	const folder = mkdtempSync(join(tmpdir(), "gizmo-context-"));
	const previous = { ...config };
	config.tokenPath = join(folder, "token");
	config.port = 0;
	t.after(() => {
		Object.assign(config, previous);
		rmSync(folder, { recursive: true, force: true });
	});
	const token = loadOrCreateToken();
	const registry = new SessionRegistry({ record() {}, all: () => new Map() });
	const updates = [], other = [];
	registry.add(editSession("edit", updates));
	registry.add(editSession("other", other));
	const server = await startBridge(registry, localService(registry));
	const socket = new WebSocket("ws://127.0.0.1:" + server.address().port);
	t.after(() => {
		socket.terminate();
		server.close();
	});
	await once(socket, "open");
	const received = [];
	socket.on("message", raw => received.push(JSON.parse(raw)));
	const send = (method, params, id) => socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
	send("session/hello", {
		token, protocolVersion: PROTOCOL_VERSION, sessionId: "solo", placeId: "edit",
		role: "server", linkId: "edit", alsoClient: true,
	}, 1);
	await once(socket, "message");
	assert.equal(received.shift().result.ok, true);
	const value = { speed: 16, enabled: false };
	send("ctx/set", { key: "r", value });
	send("ctx/snapshot", {}, 2);
	send("ctx/clear", {});
	send("ctx/snapshot", {}, 3);
	while (received.length < 4) await once(socket, "message");
	assert.deepEqual(received.map(msg => msg.method ?? msg.id), ["ctx/set", 2, "ctx/clear", 3]);
	assert.deepEqual(received[1].result.values, { r: value });
	assert.deepEqual(received[3].result.values, {});
	assert.deepEqual(updates, [received[0], received[2]]);
	assert.deepEqual(other, []);
});
