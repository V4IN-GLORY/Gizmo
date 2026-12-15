import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { config } from "./config.js";

export const DEFAULT_MAX_RETURN_CHARS = 8_000;
export const MAX_ALLOWED_RETURN_CHARS = 60_000;
const DEFAULT_MAX_SPILLS = 20;
const DEFAULT_SLICE_LIMIT = 8_000;

export interface SpillEntry {
	id: string;
	path: string;
	length: number;
	createdAt: number;
}

export interface CapResult {
	text: string;
	truncated: boolean;
	spillId?: string;
}

export interface ReadSpillOptions {
	offset?: number;
	limit?: number;
	grep?: string;
}

/**
 * Bounded on-disk overflow store for oversized tool outputs.
 * Keeps the last N spills under `~/.gizmo/out/` and evicts the oldest so a runaway dump
 * never bloats the LLM context or fills disk.
 */
export class SpillStore {
	private readonly entries = new Map<string, SpillEntry>();
	private counter = 0;

	constructor(
		private readonly dir: string = resolve(config.stateDir, "out"),
		private readonly maxEntries: number = DEFAULT_MAX_SPILLS,
	) {}

	write(fullText: string): SpillEntry {
		mkdirSync(this.dir, { recursive: true });
		this.counter += 1;
		const id = `r${this.counter}`;
		const path = join(this.dir, `${id}.txt`);
		writeFileSync(path, fullText, "utf8");

		const entry: SpillEntry = { id, path, length: fullText.length, createdAt: Date.now() };
		this.entries.set(id, entry);
		this.evictIfNeeded();
		return entry;
	}

	cap(text: string, maxChars: number = DEFAULT_MAX_RETURN_CHARS): CapResult {
		const limit = Math.max(256, Math.min(maxChars, MAX_ALLOWED_RETURN_CHARS));
		if (text.length <= limit) {
			return { text, truncated: false };
		}
		const entry = this.write(text);
		const omitted = text.length - limit;
		const hint = `\n…[truncated ${omitted.toLocaleString("en-US")} of ${text.length.toLocaleString("en-US")} chars → gizmo.out("${entry.id}",{offset:${limit}})]`;
		return {
			text: text.slice(0, limit) + hint,
			truncated: true,
			spillId: entry.id,
		};
	}

	read(id: string, options: ReadSpillOptions = {}): { ok: boolean; text: string } {
		const entry = this.entries.get(id);
		if (!entry || !existsSync(entry.path)) {
			const available = [...this.entries.keys()];
			const hint = available.length > 0 ? ` Available: ${available.join(", ")}` : "";
			return { ok: false, text: `No spilled output with id "${id}".${hint}` };
		}

		const full = readFileSync(entry.path, "utf8");
		const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_SLICE_LIMIT, MAX_ALLOWED_RETURN_CHARS));

		if (typeof options.grep === "string" && options.grep.length > 0) {
			let matcher: (line: string) => boolean;
			try {
				const re = new RegExp(options.grep, "i");
				matcher = (line) => re.test(line);
			} catch {
				const needle = options.grep.toLowerCase();
				matcher = (line) => line.toLowerCase().includes(needle);
			}
			const matched: string[] = [];
			const lines = full.split(/\r?\n/);
			for (let i = 0; i < lines.length; i++) {
				if (matcher(lines[i]!)) {
					matched.push(`${i + 1}: ${lines[i]}`);
				}
			}
			const joined = matched.length > 0 ? matched.join("\n") : `(no lines matched "${options.grep}")`;
			if (joined.length <= limit) {
				return { ok: true, text: joined };
			}
			return {
				ok: true,
				text: `${joined.slice(0, limit)}\n…[grep matched ${matched.length} lines, showing first ${limit} chars]`,
			};
		}

		const offset = Math.max(0, Math.min(options.offset ?? 0, full.length));
		const slice = full.slice(offset, offset + limit);
		const end = offset + slice.length;
		if (end < full.length) {
			return {
				ok: true,
				text: `${slice}\n…[${end}/${full.length} chars → gizmo.out("${id}",{offset:${end}})]`,
			};
		}
		return { ok: true, text: slice };
	}

	list(): SpillEntry[] {
		return [...this.entries.values()];
	}

	private evictIfNeeded(): void {
		while (this.entries.size > this.maxEntries) {
			const oldestKey = this.entries.keys().next().value;
			if (!oldestKey) break;
			const oldest = this.entries.get(oldestKey);
			this.entries.delete(oldestKey);
			if (oldest) {
				try {
					unlinkSync(oldest.path);
				} catch {
					// already removed
				}
			}
		}
	}
}

export const defaultSpillStore = new SpillStore();
