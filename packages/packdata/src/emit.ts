import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeBlocks } from "./blocks.ts";
import { writeCarving } from "./carving.ts";
import type { MetaFile } from "./contract.ts";
import {
	fileExists,
	type SkippedFile,
	type WrittenFile,
	writeJson,
} from "./files.ts";
import { Forms } from "./forms.ts";
import { writeGuide } from "./guide.ts";
import { HandlerTable } from "./handlers.ts";
import { writeIcons } from "./icons.ts";
import { itemTable, writeItems } from "./items.ts";
import { QUEST_TABLES, writeQuests } from "./quests.ts";
import { writeRecipes } from "./recipes.ts";
import { FAMILIES_ON_NEI_PAGES, PRIMARY_LANG, Source } from "./source.ts";
import { writeStructures } from "./structures.ts";
import { writeTextures } from "./textures.ts";
import { Tooltips, writeTooltips } from "./tooltips.ts";

/** Every file name the packdata format defines (PACKDATA "Overview"), in the order the summary lists them. */
const PACKDATA_FILES = [
	"items.jsonl",
	"handlers.json",
	"recipes.jsonl",
	"structures.jsonl",
	"carving.jsonl",
	"tooltips.jsonl",
	"blocks.jsonl",
	"icons/icons.json",
	"textures/atlas.json",
	"quests.jsonl",
	"questlines.json",
	"guide.jsonl",
] as const;

export interface EmitOptions {
	/** The release's `data.sqlite`. */
	dataPath: string;
	/** Its `images.sqlite`; without it the icons and block textures are skipped. */
	imagesPath?: string | null | undefined;
	outDir: string;
	/** The language of every `name` (DESIGN §16), with en_US as the fallback. Default en_US. */
	nameLang?: string | undefined;
	/** When given, the database must be this release; nothing is written otherwise. */
	release?: string | undefined;
}

export interface EmitSummary {
	release: string;
	buildKey: string | null;
	contentHash: string;
	imagesContentHash: string | null;
	schema: number;
	nameLang: string;
	files: WrittenFile[];
	skipped: SkippedFile[];
	/** Packdata files already in the output directory that this emit did not write and left as they were. */
	kept: string[];
	notes: string[];
}

const META = "meta.json";

/**
 * Writes alu's `brain/packdata/*` files from one release build (DESIGN §16 "Packdata bridge"), so the brain
 * reads this dataset with no code change. Only files with data are written; each skipped one is in the
 * summary with its reason. Output is a pure function of the two databases and `nameLang`.
 */
export function emitPackdata(options: EmitOptions): EmitSummary {
	const nameLang = options.nameLang ?? PRIMARY_LANG;
	const src = new Source(
		options.dataPath,
		options.imagesPath ?? null,
		nameLang,
	);
	try {
		if (options.release !== undefined && src.release !== options.release)
			throw new Error(
				`${options.dataPath} is release ${src.release}, not ${options.release}`,
			);
		return emit(src, options.outDir, options.imagesPath ?? null);
	} finally {
		src.close();
	}
}

function emit(
	src: Source,
	outDir: string,
	imagesPath: string | null,
): EmitSummary {
	const files: WrittenFile[] = [];
	const skipped: SkippedFile[] = [];
	const notes: string[] = [];
	const status = collectorStatus(src);
	const skip = (file: string, reason: string) => skipped.push({ file, reason });
	const took = (written: WrittenFile | null, file: string, reason: string) => {
		if (written === null) skip(file, reason);
		else files.push(written);
		return written;
	};

	if (src.lang !== PRIMARY_LANG && src.ownLangNames === 0)
		notes.push(`the build has no ${src.lang} names; every name is en_US`);

	const items = itemTable(src);
	if (items.unnamed > 0)
		notes.push(
			`${items.unnamed} items without a name in any language are left out of items.jsonl (the brain names them by id)`,
		);
	const haveItems = items.lines.length > 0;
	took(
		haveItems ? writeItems(items, outDir) : null,
		"items.jsonl",
		`no item has a name (${status("client", "nei-items", "names")})`,
	);

	const forms = new Forms(src, items);
	const handlers = new HandlerTable(src, forms);
	const { recipes } = src.data
		.prepare(`SELECT count(*) AS recipes FROM recipes WHERE hidden = 0
			 AND category NOT IN (SELECT subject FROM categories WHERE family IN ${FAMILIES_ON_NEI_PAGES})`)
		.get() as { recipes: number };
	const nei: Record<string, unknown> = {
		format: 1,
		lang: src.lang,
		pack: `GTNH ${src.release}`,
		items: items.lines.length,
	};
	if (recipes > 0) {
		const stats = writeRecipes(src, forms, handlers, outDir);
		files.push(handlers.write(outDir), stats.file);
		nei.recipes = stats.file.rows;
		nei.pages = handlers.handlers.length;
		if (stats.hidden > 0)
			notes.push(
				`${stats.hidden} GT recipes marked hidden (mHidden) are left out, as NEI leaves them out`,
			);
		if (stats.dropped > 0)
			notes.push(`${stats.dropped} recipe slots have no packdata form`);
	} else {
		const reason = `no recipes (${status("server", "gregtech-maps", "crafting", "smelting")}; ${status("client", "nei-recipes")})`;
		skip("handlers.json", reason);
		skip("recipes.jsonl", reason);
	}

	const tooltips = new Tooltips(src);
	const structures = took(
		writeStructures(src, forms, items, tooltips, outDir),
		"structures.jsonl",
		`no structures (${status("client", "structures")})`,
	);
	if (structures !== null) nei.structures = structures.rows;
	const carving = took(
		writeCarving(src, forms, outDir),
		"carving.jsonl",
		`no Chisel groups (${status("server", "chisel")})`,
	);
	if (carving !== null) nei.carving = carving.rows;

	const tips = haveItems ? writeTooltips(items, tooltips, outDir) : null;
	took(
		tips?.file ?? null,
		"tooltips.jsonl",
		haveItems
			? `no tooltips (${status("client", "tooltips")})`
			: "no items.jsonl to order them by",
	);

	const blocks = writeBlocks(src, forms, outDir);
	took(
		blocks?.file ?? null,
		"blocks.jsonl",
		`no block colours (${status("client", "blocks")})`,
	);
	if (blocks !== null) {
		nei.blocks = blocks.file.rows;
		if (blocks.outOfRange > 0)
			notes.push(
				`${blocks.outOfRange} block rows with an item meta above 15 are left out (not a placed meta)`,
			);
	}

	const icons = writeIcons(src, items, outDir);
	if (icons === null)
		skip(
			"icons/icons.json",
			imagesPath === null
				? "no images.sqlite given"
				: haveItems
					? `no item icons in images.sqlite (${status("client", "icons")})`
					: "no items.jsonl to order them by",
		);
	else files.push(...icons.files);

	const textures = writeTextures(src, blocks?.textures ?? [], outDir);
	if (textures === null)
		skip(
			"textures/atlas.json",
			imagesPath === null
				? "no images.sqlite given"
				: `no block textures in images.sqlite (${status("static", "textures")})`,
		);
	else files.push(...textures.files);

	const quests = writeQuests(src, outDir);
	if (quests === null) {
		const reason = QUEST_TABLES.every((t) => src.hasTable(t))
			? `no quest book (${status("static", "quests")})`
			: "this build has no quest tables (built before M6)";
		skip("quests.jsonl", reason);
		skip("questlines.json", reason);
	} else files.push(...quests.files);

	const guide = writeGuide(src, outDir);
	took(
		guide?.file ?? null,
		"guide.jsonl",
		src.hasTable("guide_pages")
			? `no in-game guide (${status("static", "guide")})`
			: "this build has no guide table (built before M6)",
	);

	const written = new Set(files.map((f) => f.file));
	const kept = PACKDATA_FILES.filter(
		(f) => !written.has(f) && fileExists(join(outDir, f)),
	);

	const summary: EmitSummary = {
		release: src.release,
		buildKey: src.dataset.build_key ?? null,
		contentHash: src.dataset.content_hash as string,
		imagesContentHash: src.imagesDataset?.content_hash ?? null,
		schema: Number(
			(
				src.data.prepare("PRAGMA user_version").get() as {
					user_version: number;
				}
			).user_version,
		),
		nameLang: src.lang,
		files,
		skipped,
		kept,
		notes,
	};

	const sections: Record<string, unknown> = {
		almanac: {
			format: 1,
			release: summary.release,
			buildKey: summary.buildKey,
			contentHash: summary.contentHash,
			imagesContentHash: summary.imagesContentHash,
			schema: summary.schema,
			nameLang: summary.nameLang,
			files: [...files.map((f) => f.file), META],
			skipped,
		} satisfies MetaFile["almanac"],
	};
	const source = `gtnh-almanac ${summary.release} build ${(summary.buildKey ?? summary.contentHash).slice(0, 16)}`;
	if (haveItems || recipes > 0) sections.nei = { ...nei, source };
	if (icons !== null)
		sections.icons = {
			format: 1,
			source,
			cell: icons.manifest.cell,
			icons: icons.manifest.count,
			sheets: icons.manifest.files.length,
			missing: icons.manifest.missing.length,
		};
	if (tips !== null)
		sections.tooltips = {
			format: 1,
			source,
			lang: tips.lang,
			itemsSha1: items.sha1,
			items: tips.file.rows,
			shift: tips.shift,
			ctrl: tips.ctrl,
			lines: tips.lines,
		};
	if (textures !== null)
		sections.textures = {
			format: 1,
			source,
			tile: textures.atlas.tile,
			tiles: Object.keys(textures.atlas.tiles).length,
			missing: textures.atlas.missing.length,
		};
	if (quests !== null)
		sections.quests = {
			format: 1,
			source,
			lang: src.lang,
			quests: quests.quests,
			lines: quests.lines,
			translated: quests.translated,
		};
	if (guide !== null)
		sections.guide = {
			format: 1,
			source,
			pages: guide.file.rows,
			chars: guide.chars,
			books: guide.books,
			parentsUnknown: guide.parentsUnknown,
		};
	files.push(writeJson(outDir, META, mergeMeta(outDir, sections), 1));
	return summary;
}

/**
 * Each producer of packdata owns its sections of `meta.json` and leaves the others as they were (PACKDATA
 * "Overview"); this emitter owns `almanac` and the sections of the files it wrote.
 */
function mergeMeta(
	outDir: string,
	sections: Record<string, unknown>,
): Record<string, unknown> {
	let existing: Record<string, unknown> = {};
	try {
		const parsed: unknown = JSON.parse(
			readFileSync(join(outDir, META), "utf8"),
		);
		if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
			existing = parsed as Record<string, unknown>;
	} catch {
		// No meta.json yet, or one that does not parse: it is replaced.
	}
	return { ...existing, ...sections };
}

/** "client nei-items absent, names absent": what the build's collectors say about a domain. */
function collectorStatus(src: Source) {
	const rows = src.data
		.prepare("SELECT side, collector, status FROM collectors")
		.all() as { side: string; collector: string; status: string }[];
	const byId = new Map(rows.map((r) => [`${r.side}/${r.collector}`, r.status]));
	return (side: string, ...collectors: string[]) =>
		`${side} ${collectors
			.map((c) => `${c}: ${byId.get(`${side}/${c}`) ?? "not in this build"}`)
			.join(", ")}`;
}
