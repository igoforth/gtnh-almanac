import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Collected, collect } from "./collect.ts";
import type { CrossCheck } from "./crosscheck.ts";
import { writeImages } from "./images.ts";
import { collectKeys, writeKeys } from "./keys.ts";
import { NOTICES } from "./notices.ts";
import { writeData } from "./write.ts";

/** The files a build writes in its output directory. */
export const BUILD_FILES = {
	data: "data.sqlite",
	images: "images.sqlite",
	keys: "keys.jsonl.zst",
	report: "report.json",
} as const;

const fileBytes = (path: string) => {
	const db = new DatabaseSync(path, { readOnly: true });
	const { n } = db
		.prepare(
			"SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()",
		)
		.get() as { n: number };
	db.close();
	return Number(n);
};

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
		/** Items with an en_US name: English name coverage is this over `items` (gate G3). */
		namedItems: number;
		/** Items with a tooltip in any language and mode: tooltip coverage is this over `items` (gate G3). */
		tooltips: number;
		/**
		 * Items, stacks and fluids of this build with an icon: icon coverage is this over the items, stack
		 * subjects and fluid subjects (gate G3).
		 */
		icons: number;
		/** Items, stacks and fluids of this build with an icon gap instead. */
		iconGaps: number;
		structures: number;
		carvingGroups: number;
		oreVeins: number;
		smallOres: number;
		mobDrops: number;
		overclockInputs: number;
		undergroundFluids: number;
		blocks: number;
		/** The quest book's quests and chapters, guide pages in every language, `block_textures` rows (M6). */
		quests: number;
		questLines: number;
		guidePages: number;
		blockTextures: number;
		categories: Record<string, number>;
	};
	invalid: Record<string, number>;
	errors: string[];
	collisions: { recipes: string[]; categories: string[] };
	integrity: string[];
	/** Items whose slots carry several distinct data NBT values: candidates for `nbt-identity.json`. */
	nbtCandidates: string[];
	/** Gate G5's input: server recipes against NEI's pages; `null` when the client side does not count. */
	crossCheck: CrossCheck | null;
	notes: string[];
	bytes: number;
	/** How each side's run and the static stage ended (gate G1). */
	sides: Collected["sides"];
	/** `images.sqlite`, next to `data.sqlite` (DESIGN §5.4). */
	images: {
		/** The file name in the build directory. */
		file: string;
		contentHash: string;
		tableHashes: Record<string, string>;
		bytes: number;
		/** Distinct images. */
		images: number;
		icons: number;
		gaps: number;
		/** Problems `integrity_check` and `foreign_key_check` found; empty for a sound file. */
		integrity: string[];
	};
}

/** Raw input → `data.sqlite`, `images.sqlite`, `keys.jsonl.zst` and `report.json` in `outDir` (DESIGN §3 stage 5). */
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
	const dataPath = join(outDir, BUILD_FILES.data);
	const written = await writeData(model, rows, dataPath);
	const db = new DatabaseSync(dataPath, { readOnly: true });
	const keys = collectKeys(db);
	db.close();
	await writeKeys(join(outDir, BUILD_FILES.keys), keys);

	// images.sqlite carries the same release and build key, so it stands alone next to data.sqlite.
	const imageRows = new Map(
		[...rows].filter(([key]) =>
			["release", "build_key", "notices"].includes(key),
		),
	);
	const imagesPath = join(outDir, BUILD_FILES.images);
	const { images } = collected;
	const imagesWritten = await writeImages(images, imageRows, imagesPath);

	// Coverage counts (gate G3): subjects of this build that have a name, tooltip or icon.
	const inBuild = (refs: Iterable<string>) =>
		[...refs].filter((ref) => model.subjects.has(ref)).length;
	const items = (refs: Iterable<string>) =>
		[...refs].filter(
			(ref) => ref.startsWith("item:") && model.items.has(ref.slice(5)),
		).length;
	const english = [...model.names]
		.filter(([, byLang]) => byLang.has("en_US"))
		.map(([ref]) => ref);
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
			namedItems: items(english),
			tooltips: items(model.tooltips.keys()),
			icons: inBuild(images.icons.keys()),
			iconGaps: inBuild(images.gaps.keys()),
			structures: model.structures.size,
			carvingGroups: model.carving.size,
			oreVeins: model.generation.veins.size,
			smallOres: model.generation.smallOres.size,
			mobDrops: [...model.recipes.values()].reduce(
				(n, r) => n + r.drops.length,
				0,
			),
			overclockInputs: model.overclocks.results.size,
			undergroundFluids: model.generation.fluids.size,
			blocks: model.blocks.size,
			quests: model.quests.size,
			questLines: model.questLines.size,
			guidePages: model.guidePages.size,
			blockTextures: images.textures.size,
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
		crossCheck: collected.crossCheck,
		notes: collected.notes,
		sides: collected.sides,
		bytes: fileBytes(dataPath),
		images: {
			file: BUILD_FILES.images,
			contentHash: imagesWritten.hashes.total,
			tableHashes: imagesWritten.hashes.tables,
			bytes: fileBytes(imagesPath),
			images: images.images.size,
			icons: images.icons.size,
			gaps: images.gaps.size,
			integrity: imagesWritten.integrity,
		},
	};
	await writeFile(
		join(outDir, BUILD_FILES.report),
		`${JSON.stringify(report, null, 2)}\n`,
	);
	return report;
}
