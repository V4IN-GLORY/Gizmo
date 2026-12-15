import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface RurUiDirective {
	rbxm?: string;
	width?: number;
	height?: number;
	scale?: number;
}

export interface RurRenderResult {
	png: Buffer;
	note: string;
}

/** Resolves the installed rur-native binary, or null if not available. */
export function findRurBinary(): string | null {
	const envBin = process.env.RUR_NATIVE_BIN;
	if (envBin && existsSync(envBin)) return envBin;

	const exe = process.platform === "win32" ? "rur-native.exe" : "rur-native";
	const candidates = [
		join(homedir(), ".gizmo", "bin", exe),
		join(homedir(), ".rokit", "bin", exe),
	];
	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}
	return null;
}

/**
 * Renders a serialized Roblox GUI `.rbxm` through `rur-native` (Anime-Vanguards/roblox-ui-renderer)
 * for 1:1 Roblox Studio parity: real fonts, real strokes/gradients, and real asset delivery.
 */
export async function renderUiWithRur(directive: RurUiDirective): Promise<RurRenderResult | null> {
	if (typeof directive.rbxm !== "string" || directive.rbxm.length === 0) return null;
	const bin = findRurBinary();
	if (!bin) return null;

	const workDir = mkdtempSync(join(tmpdir(), "gizmo-rur-"));
	try {
		const modelPath = join(workDir, "ui.rbxm");
		const outDir = join(workDir, "out");
		writeFileSync(modelPath, Buffer.from(directive.rbxm, "base64"));

		const w = Math.max(1, Math.round(typeof directive.width === "number" ? directive.width : 1920));
		const h = Math.max(1, Math.round(typeof directive.height === "number" ? directive.height : 1080));
		// Render at logical Studio size, capping output scale so images stay crisp without blowing up tokens.
		const rawScale = typeof directive.scale === "number" && directive.scale > 0 ? directive.scale : 1;
		const maxSide = 1600;
		const effectiveScale = Math.min(rawScale, maxSide / Math.max(w, h));
		const scaleStr = Math.max(0.25, Math.min(2, effectiveScale)).toFixed(3);

		const env = {
			...process.env,
			ROR_STUDIO_COOKIE: process.env.ROR_STUDIO_COOKIE ?? "1",
		};

		await execFileAsync(
			bin,
			[
				"render",
				"--model",
				modelPath,
				"--dir",
				outDir,
				"--viewport",
				`${w}x${h}`,
				"--scale",
				scaleStr,
				"--background",
				"16,18,22",
			],
			{ env, timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
		);

		const pngPath = join(outDir, "render.png");
		if (!existsSync(pngPath)) return null;
		const png = readFileSync(pngPath);
		return { png, note: "rendered via rur-native (Studio parity)" };
	} catch {
		return null;
	} finally {
		try {
			rmSync(workDir, { recursive: true, force: true });
		} catch {
			// Best-effort cleanup
		}
	}
}
