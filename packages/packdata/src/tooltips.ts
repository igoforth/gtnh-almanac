import { compareStrings } from "@gtnh-almanac/schema";
import type { TooltipRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import type { ItemTable } from "./items.ts";
import { PRIMARY_LANG, type Source } from "./source.ts";

export interface Tooltip {
	plain: string[];
	shift?: string[];
	ctrl?: string[];
}

/** alu's `sameLines`: the same lines once blank ones are dropped, in any order, say nothing new. */
function sameLines(a: readonly string[], b: readonly string[]): boolean {
	const x = a.filter((l) => l !== "").sort(compareStrings);
	const y = b.filter((l) => l !== "").sort(compareStrings);
	return x.length === y.length && x.every((line, i) => line === y[i]);
}

/** Every tooltip of the build in the chosen language, falling back to en_US per subject. */
export class Tooltips {
	/** The language the tooltips are in: the chosen one when the build has any tooltip in it, else en_US. */
	readonly lang: string;
	private readonly bySubject = new Map<number, Tooltip>();

	constructor(src: Source) {
		const own = new Map<number, Tooltip>();
		const english = new Map<number, Tooltip>();
		for (const row of src.data
			.prepare(
				"SELECT subject, lang, mode, lines FROM tooltips WHERE lang IN (?, ?)",
			)
			.iterate(src.lang, PRIMARY_LANG) as Iterable<{
			subject: number;
			lang: string;
			mode: "plain" | "shift" | "ctrl";
			lines: string;
		}>) {
			const map = row.lang === src.lang ? own : english;
			const t = map.get(row.subject) ?? { plain: [] };
			t[row.mode] = JSON.parse(row.lines) as string[];
			map.set(row.subject, t);
		}
		this.lang = own.size > 0 ? src.lang : PRIMARY_LANG;
		for (const [subject, t] of english) this.bySubject.set(subject, t);
		for (const [subject, t] of own) this.bySubject.set(subject, t);
	}

	of(subject: number): Tooltip | undefined {
		return this.bySubject.get(subject);
	}
}

export interface TooltipStats {
	file: WrittenFile;
	lang: string;
	shift: number;
	ctrl: number;
	lines: number;
}

/**
 * `tooltips.jsonl`: one line per `items.jsonl` line that has a tooltip, in that order, taken from the subject
 * the item line shows. `shift`/`ctrl` are written when they are not empty and differ from `tip`, as alu's
 * `TooltipExport.line` decides.
 */
export function writeTooltips(
	items: ItemTable,
	tooltips: Tooltips,
	outDir: string,
): TooltipStats | null {
	const rows: TooltipRow[] = [];
	for (const line of items.lines) {
		const t = tooltips.of(line.form);
		if (t === undefined) continue;
		const shift =
			t.shift !== undefined &&
			t.shift.length > 0 &&
			!sameLines(t.shift, t.plain)
				? t.shift
				: undefined;
		const ctrl =
			t.ctrl !== undefined && t.ctrl.length > 0 && !sameLines(t.ctrl, t.plain)
				? t.ctrl
				: undefined;
		if (t.plain.length === 0 && shift === undefined && ctrl === undefined)
			continue;
		rows.push({
			id: line.registry,
			meta: line.meta,
			tip: t.plain,
			...(shift === undefined ? {} : { shift }),
			...(ctrl === undefined ? {} : { ctrl }),
		});
	}
	if (rows.length === 0) return null;
	const out = new JsonLines(outDir, "tooltips.jsonl");
	let shift = 0;
	let ctrl = 0;
	let lines = 0;
	for (const row of rows) {
		out.add(row);
		if (row.shift) shift++;
		if (row.ctrl) ctrl++;
		lines +=
			row.tip.length + (row.shift?.length ?? 0) + (row.ctrl?.length ?? 0);
	}
	return { file: out.close(), lang: tooltips.lang, shift, ctrl, lines };
}
