import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ProgressUpdate } from "./bridge/session.js";

export interface ToolCaller {
	call(
		name: string,
		args: Record<string, unknown>,
		onProgress?: (update: ProgressUpdate) => void,
	): Promise<CallToolResult>;
}

// Higher than run_luau's 10s because the character and game scripts are still loading.
const DEFAULT_RUN_TIMEOUT_SECONDS = 20;
const MAX_RUN_TIMEOUT_SECONDS = 60;

const RUN_EXTRA_PROPERTIES: Record<string, unknown> = {
	server: { type: "string", description: "Luau to run on server (action: run)." },
	client: { type: "string", description: "Luau to run on client 1 (action: run)." },
	waitUntil: { type: "string", description: "Read-only Luau condition before server/client runs (action: run)." },
	timeoutSeconds: {
		type: "number",
		description: `Limit for each of server and client (action: run). Defaults to ${DEFAULT_RUN_TIMEOUT_SECONDS}, max ${MAX_RUN_TIMEOUT_SECONDS}.`,
		minimum: 1,
		maximum: MAX_RUN_TIMEOUT_SECONDS,
	},
	logs: { type: "boolean", description: "Return server and client logs before stopping (action: run)." },
};

const RUN_DESCRIPTION_SUFFIX =
	" action: run starts a playtest, runs optional server/client Luau and/or collects server+client logs (logs:true), and stops cleanly in one call.";

export function extendPlaytestTool(tool: Tool): Tool {
	const schema = tool.inputSchema;
	const props = (schema.properties ?? {}) as Record<string, unknown>;
	const action = (props.action ?? {}) as Record<string, unknown>;
	const existingEnum = Array.isArray(action.enum) ? action.enum : ["start", "stop", "status"];
	const nextEnum = existingEnum.includes("run") ? existingEnum : [...existingEnum, "run"];
	return {
		...tool,
		description: (tool.description ?? "") + RUN_DESCRIPTION_SUFFIX,
		inputSchema: {
			...schema,
			properties: {
				...props,
				action: { ...action, enum: nextEnum },
				...RUN_EXTRA_PROPERTIES,
			} as Tool["inputSchema"]["properties"],
		},
	};
}

function textOf(result: CallToolResult): string {
	return result.content
		.filter((block): block is { type: "text"; text: string } => block.type === "text")
		.map((block) => block.text)
		.join("\n")
		.trim();
}

export async function runPlaytestOnce(
	service: ToolCaller,
	playtestName: string,
	args: Record<string, unknown>,
	onProgress?: (update: ProgressUpdate) => void,
): Promise<CallToolResult> {
	const { server, client, waitUntil, logs, players, timeoutSeconds = DEFAULT_RUN_TIMEOUT_SECONDS } = args;
	if (server !== undefined && (typeof server !== "string" || !server)) {
		return { content: [{ type: "text", text: "server must be a non-empty string" }], isError: true };
	}
	if (client !== undefined && (typeof client !== "string" || !client)) {
		return { content: [{ type: "text", text: "client must be a non-empty string" }], isError: true };
	}
	if (waitUntil !== undefined && (typeof waitUntil !== "string" || !waitUntil)) {
		return { content: [{ type: "text", text: "waitUntil must be a non-empty string" }], isError: true };
	}
	if (logs !== undefined && typeof logs !== "boolean") {
		return { content: [{ type: "text", text: "logs must be a boolean" }], isError: true };
	}

	if (typeof timeoutSeconds !== "number" || !(timeoutSeconds >= 1 && timeoutSeconds <= MAX_RUN_TIMEOUT_SECONDS)) {
		return { content: [{ type: "text", text: `timeoutSeconds must be a number from 1 to ${MAX_RUN_TIMEOUT_SECONDS}` }], isError: true };
	}

	const prefix = playtestName.replace(/playtest$/, "");
	const startArgs: Record<string, unknown> = { action: "start" };
	if (players !== undefined) startArgs.players = players;

	const startResult = await service.call(playtestName, startArgs, onProgress);
	if (startResult.isError) return startResult;
	const startText = textOf(startResult);
	if (startText.includes("hasn't connected")) {
		const stopAfterFail = await service.call(playtestName, { action: "stop" }, onProgress);
		return {
			content: [{ type: "text", text: `${startText}\n\n${textOf(stopAfterFail)}` }],
			isError: true,
		};
	}

	const sections: string[] = [];
	let finishedSteps = 0;
	// Progress restarts the sandbox deadline, so a slow run still reaches the stop below.
	const reportStep = (message: string) => onProgress?.({ progress: ++finishedSteps, message });
	let hadError = false;
	let stopResult: CallToolResult;

	try {
		reportStep("playtest started");
		if (typeof server === "string") {
			const callArgs: Record<string, unknown> = { code: server, context: "server", timeoutSeconds };
			if (typeof waitUntil === "string") callArgs.waitUntil = waitUntil;
			const res = await service.call(prefix + "run_luau", callArgs, onProgress);
			if (res.isError) hadError = true;
			sections.push(`server:\n${textOf(res)}`);
			reportStep("server done");
		}
		if (typeof client === "string") {
			const callArgs: Record<string, unknown> = { code: client, context: "client", player: 1, timeoutSeconds };
			if (typeof waitUntil === "string" && typeof server !== "string") callArgs.waitUntil = waitUntil;
			const res = await service.call(prefix + "run_luau", callArgs, onProgress);
			if (res.isError) hadError = true;
			sections.push(`client:\n${textOf(res)}`);
			reportStep("client done");
		}
		if (logs) {
			const [serverLogs, clientLogs] = await Promise.all([
				service.call(prefix + "get_logs", { context: "server" }, onProgress),
				service.call(prefix + "get_logs", { context: "client", player: 1 }, onProgress),
			]);
			if (serverLogs.isError || clientLogs.isError) hadError = true;
			sections.push(`server_logs:\n${textOf(serverLogs)}`);
			sections.push(`client_logs:\n${textOf(clientLogs)}`);
		}
	} finally {
		stopResult = await service.call(playtestName, { action: "stop" }, onProgress);
	}

	if (stopResult.isError) hadError = true;
	sections.push(textOf(stopResult));
	return {
		content: [{ type: "text", text: sections.join("\n\n") }],
		...(hadError ? { isError: true } : {}),
	};
}
