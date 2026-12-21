import type { CarvingRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import type { Forms, Pair } from "./forms.ts";
import type { Source } from "./source.ts";

/**
 * `carving.jsonl` from `carving_groups` and `carving_members`: one Chisel group per line, by group name, its
 * variants in item-list order (the database keeps no member order). Groups of fewer than two kinds are left
 * out, as alu leaves them out.
 */
export function writeCarving(
	src: Source,
	forms: Forms,
	outDir: string,
): WrittenFile | null {
	const groups = new Map<string, { ore: string | null; members: number[] }>();
	for (const row of src.data
		.prepare(
			"SELECT g.grp, g.ore, m.subject FROM carving_groups g JOIN carving_members m ON m.grp = g.grp ORDER BY g.grp",
		)
		.iterate() as Iterable<{
		grp: string;
		ore: string | null;
		subject: number;
	}>) {
		const group = groups.get(row.grp) ?? { ore: row.ore, members: [] };
		group.members.push(row.subject);
		groups.set(row.grp, group);
	}
	const rows: CarvingRow[] = [];
	for (const [group, { ore, members }] of groups) {
		const variants = members
			.flatMap((subject) => {
				const pair = forms.pair(subject);
				return pair === null ? [] : [{ pair, name: src.name(subject) }];
			})
			.sort((a, b) => forms.byLine(a.pair as Pair, b.pair as Pair))
			.map(({ pair: [id, meta], name }) => ({
				id,
				meta,
				...(name === undefined ? {} : { name }),
			}));
		if (variants.length < 2) continue;
		rows.push({ group, ...(ore === null ? {} : { ore }), variants });
	}
	if (rows.length === 0) return null;
	const out = new JsonLines(outDir, "carving.jsonl");
	for (const row of rows) out.add(row);
	return out.close();
}
