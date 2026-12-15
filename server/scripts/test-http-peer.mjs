import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const dir = mkdtempSync(join(tmpdir(), "gizmo-http-peer-"));
process.env.GIZMO_STATE_DIR = dir;
process.env.GIZMO_PORT = "18791";

const { loadOrCreateToken } = await import("../dist/auth.js");
const { Manifest } = await import("../dist/manifest.js");
const { SessionRegistry } = await import("../dist/bridge/registry.js");
const { localService } = await import("../dist/mcp.js");
const { startBridge } = await import("../dist/bridge/server.js");

const token = loadOrCreateToken();

test("HTTP peer attaches to edit session, handles tool calls via long-poll, and detaches on close", async () => {
	const registry = new SessionRegistry(new Manifest());
	const service = localService(registry);
	const wss = await startBridge(registry, service);
	const addr = wss.address();
	assert.ok(addr && typeof addr === "object");
	const port = addr.port;
	const base = `http://127.0.0.1:${port}`;

	// Connect an edit session over WebSocket
	const editWs = new WebSocket(`ws://127.0.0.1:${port}`);
	await new Promise((resolve) => editWs.once("open", resolve));
	editWs.send(
		JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "session/hello",
			params: {
				token,
				protocolVersion: 3,
				sessionId: "edit-1",
				placeId: "123",
				placeName: "TestPlace",
				tools: [
					{
						name: "run_luau",
						description: "Run Luau",
						inputSchema: { type: "object", properties: { code: { type: "string" } } },
					},
				],
			},
		}),
	);
	await new Promise((resolve) => editWs.once("message", resolve));

	// Reject bad token and browser origin
	const badToken = await fetch(`${base}/peer/send`, {
		method: "POST",
		headers: { "X-GIZMO-Token": "wrong", "X-GIZMO-Session": "peer-1" },
		body: "{}",
	});
	assert.equal(badToken.status, 401);

	const badOrigin = await fetch(`${base}/peer/send`, {
		method: "POST",
		headers: { Origin: "https://evil.example", "X-GIZMO-Token": token, "X-GIZMO-Session": "peer-1" },
		body: "{}",
	});
	assert.equal(badOrigin.status, 403);

	// Connect playtest server peer over HTTP
	const helloRes = await fetch(`${base}/peer/send`, {
		method: "POST",
		headers: { "X-GIZMO-Token": token, "X-GIZMO-Session": "peer-1", "Content-Type": "application/json" },
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "session/hello",
			params: {
				token,
				protocolVersion: 3,
				sessionId: "peer-1",
				placeId: "123",
				placeName: "TestPlace",
				role: "server",
				linkId: "edit-1",
				alsoClient: true,
				tools: [
					{
						name: "run_luau",
						description: "Run Luau",
						inputSchema: { type: "object", properties: { code: { type: "string" } } },
					},
				],
			},
		}),
	});
	assert.equal(helloRes.status, 200);
	const helloJson = await helloRes.json();
	assert.equal(helloJson.open, true);
	assert.equal(helloJson.messages.length, 1);
	assert.equal(JSON.parse(helloJson.messages[0]).result.peerIndex, 0);

	// Start long-poll, invoke a server tool call, and reply over HTTP
	const pollPromise = fetch(`${base}/peer/poll?session=peer-1`, {
		headers: { "X-GIZMO-Token": token },
	}).then((r) => r.json());

	const callPromise = service.call("run_luau", { code: "return 42", context: "server" });

	const polled = await pollPromise;
	assert.equal(polled.messages.length, 1);
	const rpc = JSON.parse(polled.messages[0]);
	assert.equal(rpc.method, "tool/call");
	assert.equal(rpc.params.name, "run_luau");

	const replyRes = await fetch(`${base}/peer/send`, {
		method: "POST",
		headers: { "X-GIZMO-Token": token, "X-GIZMO-Session": "peer-1", "Content-Type": "application/json" },
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: rpc.id,
			result: { content: [{ type: "text", text: "returned: 42" }] },
		}),
	});
	assert.equal(replyRes.status, 200);

	const toolResult = await callPromise;
	assert.equal(toolResult.content[0].text, "returned: 42");

	// Close peer cleanly
	const closeRes = await fetch(`${base}/peer/close?session=peer-1`, {
		method: "POST",
		headers: { "X-GIZMO-Token": token },
	});
	assert.equal(closeRes.status, 200);
	assert.equal(registry.get("edit-1").peers.server, undefined);

	editWs.close();
	await new Promise((resolve) => wss.close(resolve));
});
