import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(DIST, "..", "src");

function scan(root: string, extension: string): { count: number; latest: number } {
	let count = 0;
	let latest = 0;
	for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
		if (!entry.isFile() || !entry.name.endsWith(extension) || entry.name.endsWith(`.test${extension}`)) continue;
		latest = Math.max(latest, Math.floor(statSync(join(entry.parentPath, entry.name)).mtimeMs));
		count += 1;
	}
	return { count, latest };
}

/** Fingerprints the built JS in dist/, so a process can tell when the build on disk is no longer its own. */
export function currentBuildStamp(): string {
	try {
		const { count, latest } = scan(DIST, ".js");
		return `${count}:${latest}`;
	} catch {
		return "unknown"; // a rebuild can delete files mid-scan
	}
}

export const runningBuildStamp = currentBuildStamp();

/** True when this process runs the build on disk and that build is newer than every source file. */
export function runsLatestSource(): boolean {
	if (runningBuildStamp === "unknown" || currentBuildStamp() !== runningBuildStamp) return false;
	try {
		return scan(SOURCE, ".ts").latest <= scan(DIST, ".js").latest;
	} catch {
		return false;
	}
}
