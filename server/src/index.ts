#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { WebSocketServer } from "ws";
import { currentBuildStamp, runningBuildStamp } from "./build-stamp.js";
import { config, log } from "./config.js";
import { loadOrCreateToken } from "./auth.js";
import { Manifest } from "./manifest.js";
import { SessionRegistry } from "./bridge/registry.js";
import { startBridge } from "./bridge/server.js";
import { localService, startMcp, type ToolService } from "./mcp.js";
import { connectProxy } from "./proxy.js";
import { isApplyingServerUpdate } from "./server-update.js";

const RETRY_MS = 1_000;
const SPAWN_CONNECT_ATTEMPTS = 50;
const SPAWN_CONNECT_DELAY_MS = 100;
const WMI_SPAWN_TIMEOUT_MS = 15_000;
const BUILD_CHECK_MS = 5_000;

function readBridgePidInfo(): { pid?: number; stamp?: string } {
	try {
		const raw = readFileSync(config.bridgePidPath, "utf8").trim();
		const [pidStr, stamp] = raw.split(/\s+/);
		const pid = Number(pidStr);
		return {
			pid: Number.isInteger(pid) && pid > 0 ? pid : undefined,
			stamp: stamp || undefined,
		};
	} catch {
		return {};
	}
}

function writeBridgePid(): void {
	try {
		mkdirSync(dirname(config.bridgePidPath), { recursive: true });
		writeFileSync(config.bridgePidPath, `${process.pid} ${runningBuildStamp}\n`);
	} catch (err) {
		log("couldn't write bridge pid file:", (err as Error).message);
	}
}

function clearBridgePid(): void {
	try {
		const { pid } = readBridgePidInfo();
		if (pid === process.pid) {
			rmSync(config.bridgePidPath, { force: true });
		}
	} catch {
		// already gone
	}
}

function stopBridge(): boolean {
	const { pid } = readBridgePidInfo();
	if (!pid) {
		rmSync(config.bridgePidPath, { force: true });
		return false;
	}
	try {
		process.kill(pid);
		log(`stopped Gizmo bridge (pid ${pid})`);
		rmSync(config.bridgePidPath, { force: true });
		return true;
	} catch (err) {
		log(`bridge pid ${pid} was not running: ${(err as Error).message}`);
		rmSync(config.bridgePidPath, { force: true });
		return false;
	}
}

/** Runs only the WebSocket bridge on ws://127.0.0.1:<port>, independent of any MCP client's stdio. */
async function runBridgeDaemon(): Promise<void> {
	loadOrCreateToken();
	const manifest = new Manifest();
	manifest.load();
	const registry = new SessionRegistry(manifest);
	const local = localService(registry);

	let bridge: WebSocketServer;
	try {
		bridge = await startBridge(registry, local);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
			// Another bridge already owns the port — nothing to do.
			process.exit(0);
		}
		throw err;
	}

	writeBridgePid();
	log(`bridge daemon pid ${process.pid} ready on ws://${config.host}:${config.port}`);

	const shutdown = () => {
		clearBridgePid();
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
	process.on("exit", clearBridgePid);
	restartOnNewBuild(registry, bridge);
}

/** The bridge outlives every MCP client, so nothing else would move it onto a rebuilt dist/. */
function restartOnNewBuild(registry: SessionRegistry, bridge: WebSocketServer): void {
	let previousStamp = runningBuildStamp;
	const timer = setInterval(() => {
		const stamp = currentBuildStamp();
		const settled = stamp === previousStamp; // a build still being written changes between checks
		previousStamp = stamp;
		if (stamp === runningBuildStamp || stamp === "unknown" || !settled) return;
		if (registry.isBusy() || isApplyingServerUpdate()) return;

		clearInterval(timer);
		log(`dist/ was rebuilt (${runningBuildStamp} -> ${stamp}) — restarting the bridge`);
		clearBridgePid();
		bridge.once("close", () => void spawnBridgeDaemon().finally(() => process.exit(0)));
		bridge.close();
		for (const client of bridge.clients) client.terminate();
	}, BUILD_CHECK_MS);
}

// `detached` alone isn't enough on Windows: MCP hosts end a conversation by killing its whole process
// tree, which includes the bridge. A process created through WMI has no parent in that tree.
const WMI_SPAWN_SCRIPT = `
$ErrorActionPreference = 'Stop'
$variables = [string[]](Get-ChildItem env: | Where-Object Name -ne 'GIZMO_BRIDGE_COMMAND' | ForEach-Object { $_.Name + '=' + $_.Value })
$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0; EnvironmentVariables = $variables }
$result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:GIZMO_BRIDGE_COMMAND; ProcessStartupInformation = $startup }
if ($result.ReturnValue -ne 0) { throw "Win32_Process.Create returned $($result.ReturnValue)" }
$result.ProcessId
`;

async function spawnBridgeOutsideTree(entry: string): Promise<void> {
	const { stdout } = await promisify(execFile)(
		"powershell.exe",
		["-NoProfile", "-NonInteractive", "-Command", WMI_SPAWN_SCRIPT],
		{
			env: { ...process.env, GIZMO_BRIDGE_COMMAND: `"${process.execPath}" "${entry}" --bridge` },
			timeout: WMI_SPAWN_TIMEOUT_MS,
			windowsHide: true,
		},
	);
	log(`spawned Gizmo bridge daemon outside the client's process tree (pid ${stdout.trim()})`);
}

async function spawnBridgeDaemon(): Promise<void> {
	const entry = fileURLToPath(import.meta.url);
	if (process.platform === "win32") {
		try {
			await spawnBridgeOutsideTree(entry);
			return;
		} catch (err) {
			log("couldn't start the bridge through WMI, starting it as a child instead:", (err as Error).message);
		}
	}
	const child = spawn(process.execPath, [entry, "--bridge"], {
		detached: true,
		stdio: "ignore",
		windowsHide: true,
		env: process.env,
	});
	child.unref();
	log(`spawned detached Gizmo bridge daemon (pid ${child.pid ?? "?"})`);
}

async function waitForProxy(onClose: () => void): Promise<ToolService> {
	let lastErr: Error | undefined;
	for (let attempt = 0; attempt < SPAWN_CONNECT_ATTEMPTS; attempt++) {
		try {
			return await connectProxy(onClose);
		} catch (err) {
			lastErr = err as Error;
			await new Promise((resolve) => setTimeout(resolve, SPAWN_CONNECT_DELAY_MS));
		}
	}
	throw lastErr ?? new Error("timed out connecting to Gizmo bridge daemon");
}

async function main(): Promise<void> {
	if (process.argv.includes("--stop-bridge")) {
		stopBridge();
		return;
	}
	if (process.argv.includes("--bridge")) {
		await runBridgeDaemon();
		return;
	}

	loadOrCreateToken();

	const manifest = new Manifest();
	manifest.load();
	const registry = new SessionRegistry(manifest);
	const local = localService(registry);

	// Every MCP client spawns its own Gizmo stdio process, while one detached --bridge daemon owns
	// the WebSocket port so Studio never disconnects when a client/harness restarts.
	let backend: ToolService = local;
	const listeners = new Set<() => void>();
	let settledOnce = false;
	const notifyListeners = () => {
		if (!settledOnce) return;
		for (const listener of listeners) listener();
	};

	const facade: ToolService = {
		list: async () => {
			await initialSettle;
			return backend.list();
		},
		call: async (name, args, onProgress) => {
			await initialSettle;
			const result = await backend.call(name, args, onProgress);
			if (name === "gizmo_status" && backend !== local) {
				result.content.push({
					type: "text",
					text: `this MCP process (pid ${process.pid}) is a proxy: port ${config.port} is owned by the bridge above. Its own token file is ${config.tokenPath}.`,
				});
			}
			return result;
		},
		onChanged: (listener) => void listeners.add(listener),
		offChanged: (listener) => void listeners.delete(listener),
	};
	local.onChanged(() => {
		if (backend === local) notifyListeners();
	});

	const attachProxy = (proxy: ToolService) => {
		backend = proxy;
		backend.onChanged(() => {
			notifyListeners();
		});
	};

	const settle = async (): Promise<void> => {
		const onProxyClose = () => void setTimeout(settle, RETRY_MS);
		if (config.autoDaemon) {
			// If a detached bridge daemon is running an older build than dist/ on disk, restart it automatically.
			const running = readBridgePidInfo();
			const expectedStamp = currentBuildStamp();
			if (running.pid && running.stamp !== expectedStamp) {
				log(`bridge daemon pid ${running.pid} is stale (${running.stamp ?? "unstamped"} != ${expectedStamp}) — restarting`);
				if (stopBridge()) {
					await new Promise((resolve) => setTimeout(resolve, 200));
				}
			}

			// Fast path: attach to an existing bridge daemon if one is already listening.
			try {
				attachProxy(await connectProxy(onProxyClose));
				notifyListeners();
				return;
			} catch {
				// Nothing listening yet — spawn a detached bridge daemon so Studio survives client restarts.
			}
			try {
				await spawnBridgeDaemon();
				attachProxy(await waitForProxy(onProxyClose));
				notifyListeners();
				return;
			} catch (daemonErr) {
				log("couldn't reach detached bridge daemon, falling back to in-process bridge:", (daemonErr as Error).message);
			}
		}

		try {
			await startBridge(registry, local);
			backend = local;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
			try {
				attachProxy(await connectProxy(onProxyClose));
			} catch (proxyErr) {
				log("couldn't reach the primary:", (proxyErr as Error).message);
				setTimeout(settle, RETRY_MS);
				return;
			}
		}
		notifyListeners();
	};

	// Start settling before opening stdio so the first tools/list returns the real connected
	// toolset instead of a stub followed by a cache-busting tools/list_changed notification.
	const initialSettle = settle().finally(() => {
		settledOnce = true;
	});
	await startMcp(facade);
	await initialSettle;
	log(`token at ${config.tokenPath}, cached tools at ${config.manifestPath}`);

	const shutdown = () => process.exit(0);
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}

main().catch((err) => {
	log("failed to start:", err);
	process.exit(1);
});
