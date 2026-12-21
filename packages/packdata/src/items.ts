import { createHash } from "node:crypto";
import { compareStrings, WILDCARD_META } from "@gtnh-almanac/schema";
import type { ItemRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import { PRIMARY_LANG, type Source } from "./source.ts";

/** One line of `items.jsonl`, with the subject its name, icon and tooltip come from. */
export interface ItemLine {
	registry: string;
	meta: number;
	/** The item subject. */
	item: number;
	/**
	 * The subject the line shows: the item itself, or for an item NEI lists only with NBT, the stack whose name,
	 * icon and tooltip stand for it (alu: "the first form of this id + meta in NEI's item list").
	 */
	form: number;
	row: ItemRow;
}

/**
 * The single item ordering that `items.jsonl`, the icon sheets and `tooltips.jsonl` share (DESIGN §16): icon
 * n is line n.
 */
export interface ItemTable {
	lines: ItemLine[];
	/** Item key (`registry@meta`) → line number. */
	lineOf: Map<string, number>;
	/** sha1 over `"<id>/<meta>\n"` per line, exactly as alu's `itemLines` computes it. */
	sha1: string;
	/** Items left out because no language has a name for them. */
	unnamed: number;
}

/** alu's `itemsSha1`: the SHA-1 of `<id>/<meta>` plus a newline for each line, in order (PACKDATA "Item icons"). */
export function itemsSha1(
	lines: Iterable<{ id: string; meta: number }>,
): string {
	const hash = createHash("sha1");
	for (const line of lines) hash.update(`${line.id}/${line.meta}\n`, "utf8");
	return hash.digest("hex");
}

const byRegistryMeta = (
	a: { registry: string; meta: number },
	b: { registry: string; meta: number },
) => compareStrings(a.registry, b.registry) || a.meta - b.meta;

/**
 * Orders the items: NEI's list order first (`items.nei_index`), then every other item that has a name, by
 * registry name and meta. alu appends recipe-only items in the order its export first met them; that order is
 * not a property of the data, so ours is sorted. Items no language names are left out, because the brain
 * rejects a line without a name and would otherwise prefer a placeholder over the server's own English name.
 */
export function itemTable(src: Source): ItemTable {
	const items = src.data
		.prepare("SELECT subject, registry, meta, nei_index FROM items")
		.all() as {
		subject: number;
		registry: string;
		meta: number;
		nei_index: number | null;
	}[];
	// NBT stacks per item, in key order: the first named one stands for an item NEI lists only with NBT.
	const stacks = new Map<number, number[]>();
	for (const row of src.data
		.prepare(
			"SELECT st.subject, st.item FROM stacks st JOIN subjects s ON s.id = st.subject ORDER BY s.key",
		)
		.iterate() as Iterable<{ subject: number; item: number }>) {
		const list = stacks.get(row.item);
		if (list === undefined) stacks.set(row.item, [row.subject]);
		else list.push(row.subject);
	}
	const ores = oresByItem(src);

	const listed = items
		.filter((i) => i.nei_index !== null)
		.sort((a, b) => (a.nei_index as number) - (b.nei_index as number));
	const rest = items.filter((i) => i.nei_index === null).sort(byRegistryMeta);

	const lines: ItemLine[] = [];
	const lineOf = new Map<string, number>();
	let unnamed = 0;
	for (const i of [...listed, ...rest]) {
		const own = src.name(i.subject);
		const form =
			own !== undefined
				? i.subject
				: (stacks.get(i.subject) ?? []).find((s) => src.name(s) !== undefined);
		const name = form === undefined ? undefined : src.name(form);
		if (form === undefined || name === undefined) {
			unnamed++;
			continue;
		}
		const row: ItemRow = { id: i.registry, meta: i.meta, name };
		if (src.lang !== PRIMARY_LANG) {
			const en = src.englishName(form);
			if (en !== undefined && en !== name) row.en = en;
		}
		const itemOres = [
			...new Set([
				...(ores.exact.get(`${i.registry}@${i.meta}`) ?? []),
				...(ores.wildcard.get(i.registry) ?? []),
			]),
		].sort(compareStrings);
		if (itemOres.length > 0) row.ores = itemOres;
		const variants = (stacks.get(i.subject) ?? []).filter((s) => {
			const n = src.name(s);
			return s !== form && n !== undefined && n !== name;
		}).length;
		if (variants > 0) row.variants = variants;
		lineOf.set(`${i.registry}@${i.meta}`, lines.length);
		lines.push({
			registry: i.registry,
			meta: i.meta,
			item: i.subject,
			form,
			row,
		});
	}
	return {
		lines,
		lineOf,
		sha1: itemsSha1(lines.map((l) => ({ id: l.registry, meta: l.meta }))),
		unnamed,
	};
}

/**
 * Which ore names each item is registered under, as `OreDictionary.getOreIDs` answers: its own entries plus
 * those registered for any meta of its registry name.
 */
function oresByItem(src: Source): {
	exact: Map<string, string[]>;
	wildcard: Map<string, string[]>;
} {
	const exact = new Map<string, string[]>();
	const wildcard = new Map<string, string[]>();
	for (const row of src.data
		.prepare(
			"SELECT s.key AS ore, m.registry, m.meta FROM ore_members m JOIN subjects s ON s.id = m.ore",
		)
		.iterate() as Iterable<{ ore: string; registry: string; meta: number }>) {
		const [map, key] =
			row.meta === WILDCARD_META
				? [wildcard, row.registry]
				: [exact, `${row.registry}@${row.meta}`];
		const list = map.get(key);
		if (list === undefined) map.set(key, [row.ore]);
		else list.push(row.ore);
	}
	return { exact, wildcard };
}

export function writeItems(table: ItemTable, outDir: string): WrittenFile {
	const out = new JsonLines(outDir, "items.jsonl");
	for (const line of table.lines) out.add(line.row);
	return out.close();
}
