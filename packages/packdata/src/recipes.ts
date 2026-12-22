import type { FluidRow, InputSlot, OutputSlot, RecipeRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import type { Forms, Pair } from "./forms.ts";
import type { GridRule, HandlerTable } from "./handlers.ts";
import { FAMILIES_ON_NEI_PAGES, type Source } from "./source.ts";

interface SlotRow {
	side: "in" | "out" | "other";
	slot: number;
	subject: number;
	amount: number;
	consumed: number;
	chance: number | null;
}

interface JoinedRow {
	id: number;
	key: string;
	category: number;
	eut: number | null;
	ticks: number | null;
	special: number | null;
	width: number | null;
	display_only: number;
	side: SlotRow["side"] | null;
	slot: number | null;
	subject: number | null;
	amount: number | null;
	consumed: number | null;
	chance: number | null;
}

export interface RecipeStats {
	file: WrittenFile;
	/** GT `mHidden` recipes, left out as NEI leaves them out. */
	hidden: number;
	fake: number;
	/** Slots with no packdata form (a fluid among a page's "other" stacks). */
	dropped: number;
}

/** The crafting-grid position of an input slot (PACKDATA: `g`, 0–8 row by row from the top left). */
function gridPosition(
	rule: GridRule,
	slot: number,
	width: number | null,
): number | undefined {
	if (rule === "shape" && width !== null) {
		const row = Math.floor(slot / width);
		const position = row * 3 + (slot % width);
		return row < 3 ? position : undefined;
	}
	if (rule === "slots" && slot < 9) return slot;
	return undefined;
}

const unique = (pairs: Pair[]): Pair[] => {
	const seen = new Set<string>();
	return pairs.filter(([id, meta]) => {
		const key = `${id}@${meta}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
};

/**
 * `recipes.jsonl`: one line per recipe in recipe-key order, so a line number (the brain's `ref`) stays put
 * across re-emits of one build, with the key in an additive `key` field (DESIGN §16). `h` is the page's key in
 * `handlers.json`. Fluids go in `fin`/`fout` on every page, since this database names them; `any` lists are
 * uncapped.
 */
export function writeRecipes(
	src: Source,
	forms: Forms,
	handlers: HandlerTable,
	outDir: string,
): RecipeStats {
	const out = new JsonLines(outDir, "recipes.jsonl");
	let fake = 0;
	let dropped = 0;

	const fluidRow = (
		subject: number,
		mb: number,
		chance: number | null,
	): FluidRow => ({
		f: src.subject(subject).key,
		name: forms.fluidName(subject),
		mb,
		...(chance === null ? {} : { chance: chance / 10000 }),
	});

	/** A choice's item members as `any` pairs and its fluid members as one fluid row with its alternatives. */
	const choiceParts = (subject: number, amount: number) => {
		const pairs: Pair[] = [];
		const fluids: { f: string; name: string; mb: number }[] = [];
		for (const m of forms.choice(subject)) {
			const kind = src.subject(m.subject).kind;
			if (kind === "fluid")
				fluids.push({
					f: src.subject(m.subject).key,
					name: forms.fluidName(m.subject),
					mb: m.amount ?? amount,
				});
			else {
				const pair = forms.pair(m.subject);
				if (pair !== null) pairs.push(pair);
			}
		}
		return { pairs: unique(pairs), fluids };
	};

	const fluidChoice = (
		fluids: { f: string; name: string; mb: number }[],
		chance: number | null,
	): FluidRow => {
		const [first] = fluids as [(typeof fluids)[number]];
		return {
			...first,
			...(chance === null ? {} : { chance: chance / 10000 }),
			...(fluids.length > 1 ? { alt: fluids } : {}),
		};
	};

	const input = (
		s: SlotRow,
		rule: GridRule,
		width: number | null,
		ins: InputSlot[],
		fin: FluidRow[],
	) => {
		const n = s.consumed === 1 ? s.amount : 0;
		const g = gridPosition(rule, s.slot, width);
		const at = g === undefined ? {} : { g };
		const kind = src.subject(s.subject).kind;
		if (kind === "fluid") {
			fin.push(fluidRow(s.subject, s.amount, null));
		} else if (kind === "ore") {
			ins.push({
				ore: src.subject(s.subject).key,
				n,
				any: forms.ore(s.subject),
				...at,
			});
		} else if (kind === "choice") {
			const { pairs, fluids } = choiceParts(s.subject, s.amount);
			if (fluids.length > 0) fin.push(fluidChoice(fluids, null));
			if (pairs.length > 0) ins.push({ n, any: pairs, ...at });
		} else {
			const stack = forms.stack(s.subject);
			if (stack === null) dropped++;
			else
				ins.push({
					id: stack.id,
					meta: stack.meta,
					n,
					...at,
					...(stack.name === undefined ? {} : { name: stack.name }),
				});
		}
	};

	const output = (s: SlotRow, outs: OutputSlot[], fout: FluidRow[] | null) => {
		const chance = s.chance === null ? {} : { chance: s.chance / 10000 };
		const kind = src.subject(s.subject).kind;
		if (kind === "fluid") {
			if (fout === null) dropped++;
			else fout.push(fluidRow(s.subject, s.amount, s.chance));
		} else if (kind === "ore") {
			outs.push({
				ore: src.subject(s.subject).key,
				n: s.amount,
				any: forms.ore(s.subject),
				...chance,
			});
		} else if (kind === "choice") {
			const { pairs, fluids } = choiceParts(s.subject, s.amount);
			if (fluids.length > 0) {
				if (fout === null) dropped++;
				else fout.push(fluidChoice(fluids, s.chance));
			}
			if (pairs.length > 0) outs.push({ n: s.amount, any: pairs, ...chance });
		} else {
			const stack = forms.stack(s.subject);
			if (stack === null) dropped++;
			else
				outs.push({
					id: stack.id,
					meta: stack.meta,
					n: s.amount,
					...(stack.name === undefined ? {} : { name: stack.name }),
					...chance,
				});
		}
	};

	let current: JoinedRow | null = null;
	let slots: SlotRow[] = [];
	const flush = () => {
		if (current === null) return;
		const r = current;
		const handler = handlers.forRecipe(r.category, r.width);
		const ins: InputSlot[] = [];
		const outs: OutputSlot[] = [];
		const others: OutputSlot[] = [];
		const fin: FluidRow[] = [];
		const fout: FluidRow[] = [];
		for (const s of slots) {
			if (s.side === "in") input(s, handler.grid, r.width, ins, fin);
			else if (s.side === "out") output(s, outs, fout);
			else output(s, others, null);
		}
		const row: RecipeRow = {
			h: handler.row.key,
			key: r.key,
			in: ins,
			out: outs,
			...(others.length > 0 ? { other: others } : {}),
			...(fin.length > 0 ? { fin } : {}),
			...(fout.length > 0 ? { fout } : {}),
			...(r.eut === null ? {} : { eut: r.eut }),
			...(r.ticks === null ? {} : { ticks: r.ticks }),
			...(r.special === null || r.special === 0 ? {} : { special: r.special }),
			...(r.display_only === 1 ? { fake: true as const } : {}),
		};
		if (row.fake) fake++;
		handler.row.recipes++;
		out.add(row);
	};

	const rows = src.data
		.prepare(
			`SELECT r.id, r.key, r.category, r.eut, r.ticks, r.special, r.width, r.display_only,
			        sl.side, sl.slot, sl.subject, sl.amount, sl.consumed, sl.chance
			 FROM recipes r LEFT JOIN slots sl ON sl.recipe = r.id
			 WHERE r.hidden = 0 AND r.category NOT IN (SELECT subject FROM categories WHERE family IN ${FAMILIES_ON_NEI_PAGES})
			 ORDER BY r.key, sl.side, sl.slot`,
		)
		.iterate() as Iterable<JoinedRow>;
	for (const row of rows) {
		if (current === null || row.id !== current.id) {
			flush();
			current = row;
			slots = [];
		}
		if (row.side !== null)
			slots.push({
				side: row.side,
				slot: row.slot as number,
				subject: row.subject as number,
				amount: row.amount as number,
				consumed: row.consumed as number,
				chance: row.chance,
			});
	}
	flush();

	const { hidden } = src.data
		.prepare("SELECT count(*) AS hidden FROM recipes WHERE hidden = 1")
		.get() as { hidden: number };
	return { file: out.close(), hidden, fake, dropped };
}
