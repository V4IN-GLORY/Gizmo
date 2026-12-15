import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { config } from "./config.js";

export const LIB_NAME_RE = /^[A-Z][A-Za-z0-9_]{0,31}$/;
export const MAX_LIBS_PER_PLACE = 32;
export const MAX_LIB_BYTES_PER_PLACE = 256 * 1024;

export interface StoredLib {
	name: string;
	source: string;
	hash: string;
	exports: string[];
	lastUsed: number;
}

export interface LibPayload {
	hash: string;
	source: string;
}

export interface LibSummary {
	name: string;
	hash: string;
	exports: string[];
	bytes: number;
}

function safePlaceDir(placeId: string): string {
	return placeId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "default";
}

export function hashSource(source: string): string {
	return createHash("sha256").update(source, "utf8").digest("hex").slice(0, 16);
}

/**
 * Per-place library store persisted under `~/.gizmo/libs/<placeId>/<Name>.luau`.
 * Keeps reusable Luau helpers on the server so models define them once and never
 * re-emit them in later turns, across Edit, playtest server/client, and restarts.
 */
export class LibStore {
	private readonly byPlace = new Map<string, Map<string, StoredLib>>();

	constructor(
		private readonly rootDir: string = resolve(config.stateDir, "libs"),
		private readonly maxLibsPerPlace: number = MAX_LIBS_PER_PLACE,
		private readonly maxBytesPerPlace: number = MAX_LIB_BYTES_PER_PLACE,
	) {}

	private placeMap(placeId: string): Map<string, StoredLib> {
		let map = this.byPlace.get(placeId);
		if (!map) {
			map = new Map<string, StoredLib>();
			this.byPlace.set(placeId, map);
			this.loadPlaceFromDisk(placeId, map);
		}
		return map;
	}

	private placeDir(placeId: string): string {
		return join(this.rootDir, safePlaceDir(placeId));
	}

	private loadPlaceFromDisk(placeId: string, map: Map<string, StoredLib>): void {
		const dir = this.placeDir(placeId);
		if (!existsSync(dir)) return;
		try {
			const metaPath = join(dir, "_meta.json");
			let savedExports: Record<string, string[]> = {};
			if (existsSync(metaPath)) {
				try {
					savedExports = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, string[]>;
				} catch {
					savedExports = {};
				}
			}
			for (const file of readdirSync(dir)) {
				if (!file.endsWith(".luau")) continue;
				const name = file.slice(0, -5);
				if (!LIB_NAME_RE.test(name)) continue;
				const source = readFileSync(join(dir, file), "utf8");
				map.set(name, {
					name,
					source,
					hash: hashSource(source),
					exports: Array.isArray(savedExports[name]) ? savedExports[name]! : [],
					lastUsed: Date.now(),
				});
			}
		} catch {
			// ignore corrupt directory
		}
	}

	private persistMeta(placeId: string, map: Map<string, StoredLib>): void {
		const dir = this.placeDir(placeId);
		mkdirSync(dir, { recursive: true });
		const meta: Record<string, string[]> = {};
		for (const [name, lib] of map) {
			meta[name] = lib.exports;
		}
		writeFileSync(join(dir, "_meta.json"), JSON.stringify(meta, null, 2), "utf8");
	}

	set(placeId: string, name: string, source: string, exports: string[] = []): StoredLib {
		if (!LIB_NAME_RE.test(name)) {
			throw new Error(`Invalid library name "${name}". Must match ${LIB_NAME_RE}.`);
		}
		const bytes = Buffer.byteLength(source, "utf8");
		if (bytes > this.maxBytesPerPlace) {
			throw new Error(`Library "${name}" is ${bytes} bytes, exceeding the ${this.maxBytesPerPlace}-byte place cap.`);
		}

		const map = this.placeMap(placeId);
		const entry: StoredLib = {
			name,
			source,
			hash: hashSource(source),
			exports,
			lastUsed: Date.now(),
		};
		// Re-insert so Map iteration order tracks recency for LRU eviction
		map.delete(name);
		map.set(name, entry);

		const dir = this.placeDir(placeId);
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, `${name}.luau`), source, "utf8");

		this.evictIfNeeded(placeId, map, name);
		this.persistMeta(placeId, map);
		return entry;
	}

	delete(placeId: string, name: string): boolean {
		const map = this.placeMap(placeId);
		const existed = map.delete(name);
		const filePath = join(this.placeDir(placeId), `${name}.luau`);
		if (existsSync(filePath)) {
			try {
				unlinkSync(filePath);
			} catch {
				// ignore
			}
		}
		if (existed) this.persistMeta(placeId, map);
		return existed;
	}

	list(placeId: string): LibSummary[] {
		const map = this.placeMap(placeId);
		return [...map.values()]
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((lib) => ({
				name: lib.name,
				hash: lib.hash,
				exports: lib.exports,
				bytes: Buffer.byteLength(lib.source, "utf8"),
			}));
	}

	/**
	 * Computes the minimal delta of libraries to ship to a session that already has `shipped` hashes.
	 * Returns `{ toShip, toDelete }` (both undefined when everything is up to date).
	 */
	diffForSession(
		placeId: string,
		shipped: Map<string, string>,
	): { toShip?: Record<string, LibPayload>; toDelete?: string[] } {
		const map = this.placeMap(placeId);
		const toShip: Record<string, LibPayload> = {};
		const toDelete: string[] = [];

		for (const [name, lib] of map) {
			if (shipped.get(name) !== lib.hash) {
				toShip[name] = { hash: lib.hash, source: lib.source };
				lib.lastUsed = Date.now();
			}
		}
		for (const name of shipped.keys()) {
			if (!map.has(name)) {
				toDelete.push(name);
			}
		}

		return {
			toShip: Object.keys(toShip).length > 0 ? toShip : undefined,
			toDelete: toDelete.length > 0 ? toDelete : undefined,
		};
	}

	/** Marks the shipped diff as acknowledged by the session. */
	markShipped(
		shipped: Map<string, string>,
		diff: { toShip?: Record<string, LibPayload>; toDelete?: string[] },
	): void {
		if (diff.toShip) {
			for (const [name, payload] of Object.entries(diff.toShip)) {
				shipped.set(name, payload.hash);
			}
		}
		if (diff.toDelete) {
			for (const name of diff.toDelete) {
				shipped.delete(name);
			}
		}
	}

	private totalBytes(map: Map<string, StoredLib>): number {
		let total = 0;
		for (const lib of map.values()) {
			total += Buffer.byteLength(lib.source, "utf8");
		}
		return total;
	}

	private evictIfNeeded(placeId: string, map: Map<string, StoredLib>, protectName: string): void {
		while (map.size > this.maxLibsPerPlace || this.totalBytes(map) > this.maxBytesPerPlace) {
			let victim: string | undefined;
			for (const name of map.keys()) {
				if (name !== protectName) {
					victim = name;
					break;
				}
			}
			if (!victim) break;
			map.delete(victim);
			const filePath = join(this.placeDir(placeId), `${victim}.luau`);
			if (existsSync(filePath)) {
				try {
					unlinkSync(filePath);
				} catch {
					// ignore
				}
			}
		}
	}
}

export const defaultLibStore = new LibStore();
