import { stripTypeScriptTypes } from "node:module";
import { getQuickJS, type QuickJSWASMModule, type QuickJSContext, type QuickJSDeferredPromise } from "quickjs-emscripten";

export interface ExecutionOptions {
	timeoutMs: number;
	memoryLimitBytes?: number;
	maxLogChars?: number;
	places: string[];
	/** Optional raw Luau source (string or map of name -> source) exposed as frozen `globalThis.luau`. */
	luau?: string | Record<string, string>;
	/** Invokes an underlying Gizmo tool and returns JSON-serializable data or throws. */
	invoke: (toolName: string, args: Record<string, unknown>) => Promise<unknown>;
	/** Called to obtain a function that extends the execution deadline when inner tools report progress. */
	onResetDeadline?: (reset: () => void) => void;
}

export interface ExecutionResult {
	value: unknown;
	logs: string[];
	error?: string;
}

export interface CodeExecutor {
	execute(code: string, options: ExecutionOptions): Promise<ExecutionResult>;
}

const DEFAULT_MEMORY_LIMIT = 64 * 1024 * 1024; // 64 MiB per isolate
const DEFAULT_STACK_LIMIT = 1024 * 1024; // 1 MiB call stack
const DEFAULT_MAX_LOG_CHARS = 4_000;

let quickJsPromise: Promise<QuickJSWASMModule> | undefined;

function loadQuickJs(): Promise<QuickJSWASMModule> {
	if (!quickJsPromise) quickJsPromise = getQuickJS();
	return quickJsPromise;
}

/** Pre-warms the QuickJS WASM module at server startup so the first `execute` has zero init lag. */
export function preloadQuickJs(): void {
	void loadQuickJs();
}

function wrapScript(code: string): string {
	return `async function __gizmo_main__() {\n${code}\n}\n__gizmo_main__();`;
}

/** Fallback TS type-stripper used only when QuickJS rejects a snippet with a SyntaxError. */
function stripTsFallback(wrapped: string): string | undefined {
	try {
		const stripped = stripTypeScriptTypes(wrapped, { mode: "strip" });
		return stripped !== wrapped ? stripped : undefined;
	} catch {
		return undefined;
	}
}

const BOOTSTRAP_JS = `
globalThis.console = {
	log: (...args) => __gizmoLog("log", args),
	info: (...args) => __gizmoLog("info", args),
	warn: (...args) => __gizmoLog("warn", args),
	error: (...args) => __gizmoLog("error", args),
};

const __activeTimers = new Set();
let __nextTimerId = 1;
globalThis.setTimeout = (callback, delayMs, ...args) => {
	const id = __nextTimerId++;
	__activeTimers.add(id);
	__gizmoSleep(Number(delayMs) || 0)
		.then(() => {
			if (__activeTimers.delete(id)) return callback(...args);
		})
		.catch((err) => console.error("setTimeout callback failed: " + err));
	return id;
};
globalThis.clearTimeout = (id) => void __activeTimers.delete(id);

function __makePlaceProxy(prefix) {
	return new Proxy({}, {
		get(_target, prop) {
			if (typeof prop !== "string") return undefined;
			if (prop === "then") return undefined;
			if (!prefix && prop === "status") {
				return () => __gizmoInvoke("gizmo_status", {});
			}
			if (!prefix && (prop === "help" || prop === "search")) {
				return (arg, opts) => {
					const base = typeof arg === "string" ? { tool: arg } : (arg ?? {});
					const payload = opts && typeof opts === "object" ? Object.assign({}, base, opts) : base;
					return __gizmoInvoke("gizmo_help", payload);
				};
			}
			if (!prefix && prop === "out") {
				return (id, opts) => {
					const payload = Object.assign({ id: String(id ?? "") }, opts && typeof opts === "object" ? opts : {});
					return __gizmoInvoke("gizmo_out", payload);
				};
			}
			if (!prefix && prop === "places") {
				return () => __gizmoPlaces.slice();
			}
			if (!prefix && prop === "place") {
				return (placeName) => __makePlaceProxy(String(placeName) + "__");
			}
			const fullName = prefix ? prefix + prop : prop;
			return (args) => __gizmoInvoke(fullName, args === undefined ? {} : args);
		},
	});
}

async function __gizmoInvoke(name, args) {
	const raw = await __gizmoCallRaw(String(name), JSON.stringify(args ?? {}));
	const parsed = JSON.parse(raw);
	if (parsed && parsed.__gizmoError) {
		throw new Error(parsed.__gizmoError);
	}
	return parsed;
}

globalThis.gizmo = __makePlaceProxy("");
if (typeof __gizmoLuau !== "undefined") {
	globalThis.luau = typeof __gizmoLuau === "object" && __gizmoLuau !== null
		? Object.freeze(__gizmoLuau)
		: __gizmoLuau;
}
`;

function formatLogArg(arg: unknown): string {
	if (typeof arg === "string") return arg;
	try {
		return JSON.stringify(arg);
	} catch {
		return String(arg);
	}
}

export class QuickJsExecutor implements CodeExecutor {
	async execute(code: string, options: ExecutionOptions): Promise<ExecutionResult> {
		const QuickJS = await loadQuickJs();
		const runtime = QuickJS.newRuntime();
		const logs: string[] = [];
		let logChars = 0;
		const maxLogChars = options.maxLogChars ?? DEFAULT_MAX_LOG_CHARS;

		let deadline = Date.now() + options.timeoutMs;
		let timedOut = false;
		let disposed = false;

		let asyncTimer: NodeJS.Timeout | undefined;
		let rejectOnTimeout: ((err: Error) => void) | undefined;

		const resetDeadline = () => {
			deadline = Date.now() + options.timeoutMs;
			if (asyncTimer) clearTimeout(asyncTimer);
			asyncTimer = setTimeout(() => {
				timedOut = true;
				rejectOnTimeout?.(new Error(`Code execution timed out after ${options.timeoutMs}ms`));
			}, options.timeoutMs);
		};

		options.onResetDeadline?.(resetDeadline);
		resetDeadline();

		runtime.setMemoryLimit(options.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT);
		runtime.setMaxStackSize(DEFAULT_STACK_LIMIT);
		runtime.setInterruptHandler(() => {
			if (Date.now() > deadline) {
				timedOut = true;
				return true;
			}
			return false;
		});

		const vm = runtime.newContext();
		const pendingDeferred = new Set<QuickJSDeferredPromise>();
		const sleepTimers = new Set<NodeJS.Timeout>();

		const pumpJobs = () => {
			if (disposed) return;
			while (runtime.hasPendingJob()) {
				const job = runtime.executePendingJobs(1);
				if (job.error) {
					const err = vm.dump(job.error);
					job.error.dispose();
					throw new Error(typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err));
				}
			}
		};

		try {
			// Inject places array
			const placesHandle = vm.evalCode(JSON.stringify(options.places));
			if (placesHandle.error) {
				const msg = formatQuickJsError(vm, placesHandle.error);
				placesHandle.error.dispose();
				return { value: undefined, logs, error: msg };
			}
			vm.setProp(vm.global, "__gizmoPlaces", placesHandle.value);
			placesHandle.value.dispose();

			// Inject optional raw Luau payload (string or map) so snippets avoid JS double-escaping
			if (options.luau !== undefined) {
				const luauHandle = vm.evalCode(`(${JSON.stringify(options.luau)})`);
				if (luauHandle.error) {
					const msg = formatQuickJsError(vm, luauHandle.error);
					luauHandle.error.dispose();
					return { value: undefined, logs, error: msg };
				}
				vm.setProp(vm.global, "__gizmoLuau", luauHandle.value);
				luauHandle.value.dispose();
			}

			// Inject console log bridge
			const logFn = vm.newFunction("__gizmoLog", (levelHandle, argsHandle) => {
				const level = vm.getString(levelHandle);
				const dumped = vm.dump(argsHandle) as unknown[];
				const line = (level === "log" || level === "info" ? "" : `[${level}] `) + dumped.map(formatLogArg).join(" ");
				if (logChars < maxLogChars) {
					const remaining = maxLogChars - logChars;
					const clipped = line.length > remaining ? `${line.slice(0, remaining)}…[truncated]` : line;
					logs.push(clipped);
					logChars += clipped.length;
				}
			});
			vm.setProp(vm.global, "__gizmoLog", logFn);
			logFn.dispose();

			// Inject async tool call bridge
			const callFn = vm.newFunction("__gizmoCallRaw", (nameHandle, argsJsonHandle) => {
				const toolName = vm.getString(nameHandle);
				const argsJson = vm.getString(argsJsonHandle);
				let parsedArgs: Record<string, unknown> = {};
				let badArgsKind: string | undefined;
				try {
					const decoded = JSON.parse(argsJson);
					if (decoded && typeof decoded === "object" && !Array.isArray(decoded)) {
						parsedArgs = decoded as Record<string, unknown>;
					} else if (decoded !== null && decoded !== undefined) {
						badArgsKind = Array.isArray(decoded) ? "an array" : `a ${typeof decoded}`;
					}
				} catch {
					// leave empty
				}

				const deferred = vm.newPromise();
				pendingDeferred.add(deferred);

				const invocation = badArgsKind
					? Promise.reject(
							new Error(
								`gizmo.${toolName}() takes a single options object, not ${badArgsKind}. Example: await gizmo.run_luau({ code: luau }) — or call await gizmo.help("${toolName}") for its arguments.`,
							),
						)
					: options.invoke(toolName, parsedArgs);

				void invocation.then(
						(result) => {
							if (disposed || !pendingDeferred.has(deferred)) return;
							pendingDeferred.delete(deferred);
							const payload = JSON.stringify(result ?? null);
							const strHandle = vm.newString(payload);
							deferred.resolve(strHandle);
							strHandle.dispose();
							try {
								pumpJobs();
							} catch {
								// Top-level promise handler catches rejections
							}
						},
						(err: unknown) => {
							if (disposed || !pendingDeferred.has(deferred)) return;
							pendingDeferred.delete(deferred);
							const message = err instanceof Error ? err.message : String(err);
							const payload = JSON.stringify({ __gizmoError: message });
							const strHandle = vm.newString(payload);
							deferred.resolve(strHandle);
							strHandle.dispose();
							try {
								pumpJobs();
							} catch {
								// Top-level promise handler catches rejections
							}
						},
					);

				return deferred.handle;
			});
			vm.setProp(vm.global, "__gizmoCallRaw", callFn);
			callFn.dispose();

			const sleepFn = vm.newFunction("__gizmoSleep", (delayHandle) => {
				const deferred = vm.newPromise();
				pendingDeferred.add(deferred);
				const timer = setTimeout(() => {
					sleepTimers.delete(timer);
					pendingDeferred.delete(deferred);
					deferred.resolve(vm.undefined);
					try {
						pumpJobs();
					} catch {
						// Top-level promise handler catches rejections
					}
				}, vm.getNumber(delayHandle));
				sleepTimers.add(timer);
				return deferred.handle;
			});
			vm.setProp(vm.global, "__gizmoSleep", sleepFn);
			sleepFn.dispose();

			// Run bootstrap
			const boot = vm.evalCode(BOOTSTRAP_JS, "gizmo-bootstrap.js");
			if (boot.error) {
				const msg = formatQuickJsError(vm, boot.error);
				boot.error.dispose();
				return { value: undefined, logs, error: `Bootstrap error: ${msg}` };
			}
			boot.value.dispose();

			// Run user script (wrapped in async function returning a Promise).
			// Try raw JS first; only invoke Node's TS stripper if QuickJS hits a SyntaxError.
			const wrapped = wrapScript(code);
			let evalRes = vm.evalCode(wrapped, "gizmo-script.js");
			if (evalRes.error && !timedOut) {
				const firstErr = formatQuickJsError(vm, evalRes.error);
				if (firstErr.startsWith("SyntaxError:")) {
					const stripped = stripTsFallback(wrapped);
					if (stripped) {
						evalRes.error.dispose();
						evalRes = vm.evalCode(stripped, "gizmo-script.js");
					}
				}
			}
			if (evalRes.error) {
				const msg = timedOut
					? `Code execution timed out after ${options.timeoutMs}ms`
					: formatQuickJsError(vm, evalRes.error);
				evalRes.error.dispose();
				return { value: undefined, logs, error: msg };
			}

			// Await the QuickJS Promise with timeout race
			const hostPromise = vm.resolvePromise(evalRes.value);
			evalRes.value.dispose();
			pumpJobs();

			const timeoutPromise = new Promise<never>((_resolve, reject) => {
				rejectOnTimeout = reject;
			});

			const settled = await Promise.race([hostPromise, timeoutPromise]);
			if (settled.error) {
				const msg = timedOut
					? `Code execution timed out after ${options.timeoutMs}ms`
					: formatQuickJsError(vm, settled.error);
				settled.error.dispose();
				return { value: undefined, logs, error: msg };
			}

			const value = vm.dump(settled.value);
			settled.value.dispose();
			return { value, logs };
		} catch (err) {
			const message = timedOut
				? `Code execution timed out after ${options.timeoutMs}ms`
				: err instanceof Error
					? err.message
					: String(err);
			return { value: undefined, logs, error: message };
		} finally {
			disposed = true;
			if (asyncTimer) clearTimeout(asyncTimer);
			for (const timer of sleepTimers) clearTimeout(timer);
			for (const deferred of pendingDeferred) {
				try {
					deferred.dispose();
				} catch {
					// already disposed
				}
			}
			pendingDeferred.clear();
			vm.dispose();
			runtime.dispose();
		}
	}
}

function formatQuickJsError(vm: QuickJSContext, errorHandle: Parameters<QuickJSContext["dump"]>[0]): string {
	const dumped = vm.dump(errorHandle);
	if (typeof dumped === "object" && dumped !== null) {
		const record = dumped as { name?: unknown; message?: unknown; stack?: unknown };
		const name = typeof record.name === "string" ? record.name : "Error";
		const message = typeof record.message === "string" ? record.message : JSON.stringify(dumped);
		return `${name}: ${message}`;
	}
	return String(dumped);
}
