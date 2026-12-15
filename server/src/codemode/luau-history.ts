export type LuauPayload = string | Record<string, string>;

export interface LuauEdit {
	old: string;
	new: string;
}

interface SentLuau {
	luau: LuauPayload;
	code: string;
}

type EditOutcome = { ok: true; sent: SentLuau } | { ok: false; error: string };

const MAX_ENTRIES = 20;
const PREVIEW_CHARS = 80;

function countOf(source: string, text: string): number {
	return source.split(text).length - 1;
}

/** Applies every edit in order; each `old` must sit in exactly one place across the payload's sources. */
function applyEdits(luau: LuauPayload, edits: LuauEdit[]): { ok: true; luau: LuauPayload } | { ok: false; editIndex: number; matches: number } {
	const sources = typeof luau === "string" ? { luau } : { ...luau };
	for (const [editIndex, edit] of edits.entries()) {
		let matches = 0;
		let target = "";
		for (const [name, source] of Object.entries(sources)) {
			const count = countOf(source, edit.old);
			if (count > 0) target = name;
			matches += count;
		}
		if (matches !== 1) return { ok: false, editIndex, matches };
		sources[target as keyof typeof sources] = sources[target as keyof typeof sources]!.replace(edit.old, () => edit.new);
	}
	return { ok: true, luau: typeof luau === "string" ? sources.luau! : sources };
}

/** Remembers the Luau a client sent, so a fix to a long script costs only the changed lines. */
export class LuauHistory {
	private readonly entries: SentLuau[] = [];

	record(sent: SentLuau): void {
		this.entries.push(sent);
		if (this.entries.length > MAX_ENTRIES) this.entries.shift();
	}

	/** Patches the newest source the edits fit, since short check scripts are often sent after the long one. */
	edit(edits: LuauEdit[]): EditOutcome {
		if (this.entries.length === 0) return { ok: false, error: "edits: no `luau` has been sent in this session yet. Send the full source first." };

		let closest = { editIndex: -1, matches: 0 };
		for (const sent of [...this.entries].reverse()) {
			const result = applyEdits(sent.luau, edits);
			if (result.ok) return { ok: true, sent: { luau: result.luau, code: sent.code } };
			if (result.editIndex > closest.editIndex || (result.editIndex === closest.editIndex && closest.matches === 0)) closest = result;
		}

		const preview = JSON.stringify(edits[closest.editIndex]!.old.slice(0, PREVIEW_CHARS));
		const problem = closest.matches === 0 ? "was not found" : `matches ${closest.matches} places, so add surrounding text to make it unique`;
		return { ok: false, error: `edits[${closest.editIndex}]: old ${preview} ${problem}. Nothing ran and no edit was kept.` };
	}
}
