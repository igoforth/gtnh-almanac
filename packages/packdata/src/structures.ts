import { compareStrings } from "@gtnh-almanac/schema";
import type { StructureRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import type { Forms } from "./forms.ts";
import type { ItemTable } from "./items.ts";
import { parseItemKey, type Source } from "./source.ts";
import type { Tooltips } from "./tooltips.ts";

interface Part {
	id: string;
	meta: number;
	name?: string;
}

const AIR: Part = { id: "minecraft:air", meta: 0 };

/**
 * alu's palette entry for a placed block (`StructureExport.read`): the block's registry name, with the meta of
 * the item it is picked as when that item is the block's own (machine parts, told apart by item meta), else
 * the placed meta; and that item's name.
 */
function part(
	src: Source,
	entry: { block: string; item: string | null },
): Part {
	const block = parseItemKey(entry.block);
	const item = entry.item === null ? null : parseItemKey(entry.item);
	const meta =
		item !== null && item.registry === block.registry ? item.meta : block.meta;
	const named =
		(entry.item === null ? undefined : src.itemIds.get(entry.item)) ??
		src.itemIds.get(entry.block);
	const name = named === undefined ? undefined : src.name(named);
	return { id: block.registry, meta, ...(name === undefined ? {} : { name }) };
}

/**
 * `structures.jsonl` from the `structures` table: one line per controller and set of tiers, in item-list order
 * of the controllers. Palette entries that alu would write the same way merge, and the runs follow. `info` and
 * `structureInfo` are the controller's plain and Shift tooltip (PACKDATA: "A multiblock controller's shift
 * version is the same text as structureInfo"), on its first line only, blank lines left out as alu does.
 */
export function writeStructures(
	src: Source,
	forms: Forms,
	items: ItemTable,
	tooltips: Tooltips,
	outDir: string,
): WrittenFile | null {
	const rows = src.data
		.prepare(
			"SELECT controller, tiers, max_tier, size, origin, facing, palette, runs FROM structures",
		)
		.all() as {
		controller: number;
		tiers: string;
		max_tier: number;
		size: string;
		origin: string;
		facing: StructureRow["facing"];
		palette: string;
		runs: string;
	}[];
	if (rows.length === 0) return null;
	const entries = rows.flatMap((r) => {
		const controller = forms.pair(r.controller);
		if (controller === null) return [];
		const tiers = JSON.parse(r.tiers) as number[];
		return [
			{
				r,
				controller,
				tiers,
				line:
					items.lineOf.get(`${controller[0]}@${controller[1]}`) ??
					Number.MAX_SAFE_INTEGER,
			},
		];
	});
	entries.sort(
		(a, b) =>
			a.line - b.line ||
			compareStrings(a.controller[0], b.controller[0]) ||
			a.controller[1] - b.controller[1] ||
			(a.tiers[0] ?? 0) - (b.tiers[0] ?? 0),
	);

	const out = new JsonLines(outDir, "structures.jsonl");
	const described = new Set<number>();
	for (const { r, controller, tiers } of entries) {
		const source = JSON.parse(r.palette) as {
			block: string;
			item: string | null;
		}[];
		const palette: Part[] = [AIR];
		const index = new Map<string, number>([["minecraft:air/0", 0]]);
		const remap = source.map((entry, i) => {
			if (i === 0 || entry.block === "minecraft:air@0") return 0;
			const p = part(src, entry);
			const key = `${p.id}/${p.meta}`;
			const known = index.get(key);
			if (known !== undefined) return known;
			index.set(key, palette.length);
			palette.push(p);
			return palette.length - 1;
		});
		const runs: number[] = [];
		const counts = new Map<number, number>();
		const raw = JSON.parse(r.runs) as number[];
		for (let i = 0; i + 1 < raw.length; i += 2) {
			const at = remap[raw[i] as number] ?? 0;
			const n = raw[i + 1] as number;
			if (at !== 0) counts.set(at, (counts.get(at) ?? 0) + n);
			if (runs.length > 0 && runs[runs.length - 2] === at)
				runs[runs.length - 1] = (runs[runs.length - 1] as number) + n;
			else runs.push(at, n);
		}
		const name = src.name(r.controller) ?? `${controller[0]}/${controller[1]}`;
		const row: StructureRow = {
			id: controller[0],
			meta: controller[1],
			name,
			tiers,
			maxTier: r.max_tier,
			size: JSON.parse(r.size) as StructureRow["size"],
			controller: JSON.parse(r.origin) as StructureRow["controller"],
			facing: r.facing,
			blocks: [...counts].map(([at, n]) => ({
				...(palette[at] as Part),
				n,
			})),
			palette,
			runs,
		};
		if (!described.has(r.controller)) {
			described.add(r.controller);
			const tip = tooltips.of(r.controller);
			const info = tip?.plain.filter((l) => l !== "") ?? [];
			const structureInfo = tip?.shift?.filter((l) => l !== "") ?? [];
			if (info.length > 0) row.info = info;
			if (structureInfo.length > 0) row.structureInfo = structureInfo;
		}
		out.add(row);
	}
	return out.close();
}
