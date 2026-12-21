import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Collected, collect } from "./collect.ts";
import { collectKeys, writeKeys } from "./keys.ts";
import { NOTICES } from "./notices.ts";
import { writeData } from "./write.ts";

export interface BuildOptions {
	rawDir: string;
	outDir: string;
	/** Extra `dataset` rows known to the caller: channel, pack hashes, run keys, commit (DESIGN §5.2). */
	dataset?: Readonly<Record<string, string>>;
}

export interface BuildReport {
	release: string;
	contentHash: string;
	/** sha256 per content table, for comparing builds (DESIGN §5.7). */
	tableHashes: Record<string, string>;
	counts: {
		subjects: Record<string, number>;
		items: number;
		itemsInNei: number;
		recipes: number;
		duplicates: number;
		slots: number;
		names: number;
		categories: Record<string, number>;
	};
	invalid: Record<string, number>;
	errors: string[];
	collisions: { recipes: string[]; categories: string[] };
	integrity: string[];
	/** Items whose slots carry several distinct data NBT values: candidates for `nbt-identity.json`. */
	nbtCandidates: string[];
	/** NEI pages that draw a registry family: recipes seen per family, for gate G5. */
	crossCheck: Record<string, number>;
	notes: string[];
	bytes: number;
	/** How each side's run ended (gate G1). */
	sides: Collected["sides"];
}

/** Raw input → `data.sqlite`, `keys.jsonl.zst` and `report.json` in `outDir` (DESIGN §3 stage 5). */
export async function buildRelease({
	rawDir,
	outDir,
	dataset = {},
}: BuildOptions): Promise<BuildReport> {
	const collected = await collect(rawDir);
	const { model } = collected;
	await mkdir(outDir, { recursive: true });

	const rows = new Map<string, string>([
		["release", collected.release],
		["minecraft", "1.7.10"],
		["languages", JSON.stringify(collected.languages)],
		["notices", NOTICES],
		...Object.entries(dataset),
	]);
	const dataPath = join(outDir, "data.sqlite");
	const written = await writeData(model, rows, dataPath);

	const db = new DatabaseSync(dataPath, { readOnly: true });
	const keys = collectKeys(db);
	const bytes = Number(
		(
			db
				.prepare(
					"SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()",
				)
				.get() as { n: number }
		).n,
	);
	db.close();
	await writeKeys(join(outDir, "keys.jsonl.zst"), keys);

	const subjects: Record<string, number> = {};
	for (const s of model.subjects.values())
		subjects[s.kind] = (subjects[s.kind] ?? 0) + 1;
	const categories: Record<string, number> = {};
	let duplicates = 0;
	let slots = 0;
	for (const r of model.recipes.values()) {
		categories[r.category] = (categories[r.category] ?? 0) + 1;
		duplicates += r.copies - 1;
		slots += r.slots.length;
	}
	const report: BuildReport = {
		release: collected.release,
		contentHash: written.hashes.total,
		tableHashes: written.hashes.tables,
		counts: {
			subjects: Object.fromEntries(Object.entries(subjects).sort()),
			items: model.items.size,
			itemsInNei: [...model.items.values()].filter((i) => i.inNei).length,
			recipes: model.recipes.size,
			duplicates,
			slots,
			names: [...model.names.values()].reduce(
				(n, byLang) => n + byLang.size,
				0,
			),
			categories: Object.fromEntries(Object.entries(categories).sort()),
		},
		invalid: collected.invalid,
		errors: collected.errors,
		collisions: {
			recipes: [...model.collisions.recipes].sort(),
			categories: [...model.collisions.categories].sort(),
		},
		integrity: written.integrity,
		nbtCandidates: [...model.slotNbt]
			.filter(([, set]) => set.size > 1)
			.map(([item]) => item)
			.sort(),
		crossCheck: Object.fromEntries(Object.entries(collected.crossCheck).sort()),
		notes: collected.notes,
		sides: collected.sides,
		bytes,
	};
	await writeFile(
		join(outDir, "report.json"),
		`${JSON.stringify(report, null, 2)}\n`,
	);
	return report;
}
