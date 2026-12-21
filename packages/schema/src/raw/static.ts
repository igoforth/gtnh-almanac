import { z } from "zod";
import { NbtCompound } from "../nbt.ts";
import { FluidForm } from "./common.ts";
import { RAW_FORMAT, RunCollector } from "./run.ts";

// The static stage's raw input (DESIGN §7): what `packages/static` reads from the client pack zip without a game.
// Records carry facts as the pack writes them; the builder applies alu's rules (text cleaning, chapter order,
// count and meta defaults) and derives every key.

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const uuid = z
	.string()
	.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/** `static/run.json`, written when the readers finish; `done` is written after it. */
export const StaticRun = z.strictObject({
	side: z.literal("static"),
	format: z.literal(RAW_FORMAT),
	/** `tree(packages/static)` of the code that read the pack (DESIGN §10). */
	reader: z.strictObject({ tree: z.string().min(1) }),
	release: z.string().min(1),
	/** The client pack zip that was read: the static stage is a pure function of it. */
	client: z.strictObject({ sha256 }),
	/** The vanilla client jar read for vanilla block textures, as the pack's `net.minecraft` patch names it. */
	minecraft: z
		.strictObject({
			name: z.string().min(1),
			sha1: z.string().regex(/^[0-9a-f]{40}$/),
		})
		.nullable(),
	startedAt: z.iso.datetime({ offset: true }),
	finishedAt: z.iso.datetime({ offset: true }),
	status: z.enum(["ok", "failed"]),
	collectors: z.array(RunCollector),
});
export type StaticRun = z.infer<typeof StaticRun>;

/**
 * An item as the quest book names it (BetterQuesting's item JSON). `m` is `Damage` as written; absent, negative
 * or 32767 means any variant. `n` is `Count` as written (alu counts less than 1 as 1). `ore` is a non-empty
 * `OreDict`: anything under that ore name also counts. `nbt` is a non-empty `tag`, as typed NBT (DESIGN §6.1).
 */
export const QuestItem = z.strictObject({
	r: z.string().min(1),
	m: z.int().optional(),
	n: z.int(),
	ore: z.string().min(1).optional(),
	nbt: NbtCompound.optional(),
});
export type QuestItem = z.infer<typeof QuestItem>;

/** A `location` task's place: fields as written, with alu's defaults (`posY` 0, name and structure ''). */
export const QuestLocation = z.strictObject({
	name: z.string(),
	dim: z.int().optional(),
	x: z.int(),
	y: z.int(),
	z: z.int(),
	range: z.int().optional(),
	biome: z.int().optional(),
	structure: z.string(),
	invert: z.boolean(),
});

/**
 * One task, in the quest's order. The fields are the ones alu reads (`task()` in make-packdata.py); each
 * optional field is present exactly when the task has it.
 */
export const QuestTask = z.strictObject({
	/** `taskID` as written, e.g. `bq_standard:retrieval`; `unknown` when the task has none. */
	type: z.string().min(1),
	/** `requiredItems`, in order. */
	items: z.array(QuestItem),
	/** `requireOnlyOneItem`. */
	anyOne: z.boolean(),
	/** `ignoreNBT`. */
	ignoreNbt: z.boolean(),
	/** `consume`, when the task has the field. */
	consume: z.boolean().optional(),
	/** `requiredFluids` that name a fluid, in order: `FluidName` and `Amount` (L). */
	fluids: z.array(FluidForm),
	/** `allowCraft`, `allowSmelt`, `allowAnvil`, when the task has any of them. */
	allow: z
		.strictObject({
			craft: z.boolean(),
			smelt: z.boolean(),
			anvil: z.boolean(),
		})
		.optional(),
	/** `target`, when it is a non-empty entity name (hunt, meeting). */
	target: z.string().min(1).optional(),
	/** With `target`: `required`, else `amount`, when it is an integer. */
	count: z.int().optional(),
	/** `range`, when it is an integer. */
	range: z.int().optional(),
	/** When the task has `posX` and `posZ`. */
	location: QuestLocation.optional(),
});
export type QuestTask = z.infer<typeof QuestTask>;

/** One reward, in the quest's order (`reward()` in make-packdata.py). */
export const QuestReward = z.strictObject({
	/** `rewardID` as written, e.g. `bq_standard:choice`; `unknown` when the reward has none. */
	type: z.string().min(1),
	/** `rewards`, or `choices` when `rewards` lists none. */
	items: z.array(QuestItem),
	/** `questID` (questcompletion), when it decodes to a UUID. */
	quest: uuid.optional(),
	/** `amount` (xp), when it is an integer; `levels` is `isLevels`. */
	amount: z.int().optional(),
	levels: z.boolean(),
});
export type QuestReward = z.infer<typeof QuestReward>;

/**
 * `quests.jsonl.gz`: one record per quest. Text is as the quest file writes it, with its colour codes and
 * `[questlink]` tags. `pre` keeps the file's order and may name quests the book lacks.
 */
export const QuestRecord = z.strictObject({
	uuid,
	/**
	 * The quest's place in the quest database, from 0: its position in `questDatabase` (single file), or its
	 * file's entry order in the zip (directory layout). alu walks prerequisites in this order, and where they form
	 * a cycle that walk decides each chapter's order.
	 */
	position: z.int().min(0),
	name: z.string(),
	desc: z.string(),
	/** `isMain`. */
	main: z.boolean(),
	/** `visibility`, `questLogic`, `taskLogic` and `repeatTime` as written, when present. */
	visibility: z.string().optional(),
	logic: z.string().optional(),
	taskLogic: z.string().optional(),
	repeat: z.int().optional(),
	autoClaim: z.boolean(),
	icon: QuestItem.optional(),
	pre: z.array(uuid),
	tasks: z.array(QuestTask),
	rewards: z.array(QuestReward),
});
export type QuestRecord = z.infer<typeof QuestRecord>;

/** One chapter of `questlines.json`. */
export const QuestLineRecord = z.strictObject({
	uuid,
	/**
	 * Position in the book's chapter order, from 0: `QuestLinesOrder.txt` then the unlisted chapters by id
	 * (directory layout), or `order` then file position (single-file layout).
	 */
	order: z.int().min(0),
	name: z.string(),
	desc: z.string(),
	visibility: z.string().optional(),
	icon: QuestItem.optional(),
	/** The chapter's entries as written: a quest and its place on the canvas. Entries may repeat or name quests the book lacks. */
	quests: z.array(z.strictObject({ uuid, x: z.int(), y: z.int() })),
});
export type QuestLineRecord = z.infer<typeof QuestLineRecord>;

/** `questlines.json`: the chapters, one JSON document. `order` carries the book's order, so array order is not a fact. */
export const QuestLinesFile = z.strictObject({
	lines: z.array(QuestLineRecord),
});
export type QuestLinesFile = z.infer<typeof QuestLinesFile>;

/**
 * An item as a guide page names it (`guide_item()` in make-packdata.py): `mod:name`, `mod:name:meta`,
 * `mod:name:*`, or `mod:name 1,2,5-9` for a list of metas and ranges.
 */
export const GuideItem = z.strictObject({
	id: z.string().min(1),
	meta: z.int().min(0).optional(),
	metas: z
		.array(z.union([z.int().min(0), z.tuple([z.int().min(0), z.int().min(0)])]))
		.min(1)
		.optional(),
});
export type GuideItem = z.infer<typeof GuideItem>;

/**
 * `guide.jsonl.gz`: one page of a GuideNH guide pack (`config/guidenh/*.zip`), `assets/<book>/guidenh/_<lang>/<path>`.
 * Front-matter fields are read the way alu reads them; `text` is the body after the front matter, as written.
 */
export const GuideRecord = z.strictObject({
	/** The guide pack's file name; a later pack's page replaces an earlier one's. */
	pack: z.string().min(1),
	book: z.string().min(1),
	/** The language folder as written, e.g. `en_us`. */
	lang: z.string().regex(/^[a-z]{2}_[a-z]{2}$/),
	path: z.string().min(1),
	/** `navigation.title`, else the first level-1 heading of the body. */
	title: z.string().optional(),
	/** `navigation.parent` as written; the builder resolves it to a page path. */
	parent: z.string().optional(),
	/** `navigation.position` read as a decimal integer. */
	position: z.int().optional(),
	icon: GuideItem.optional(),
	/** `item_ids` then `item_id`. */
	items: z.array(GuideItem),
	/** `quest_ids`: quest book base64 ids, as written. */
	quests: z.array(z.string()),
	categories: z.array(z.string()),
	author: z.string().optional(),
	date: z.string().optional(),
	text: z.string(),
});
export type GuideRecord = z.infer<typeof GuideRecord>;

/** A `.png.mcmeta` animation section, as written. */
export const TextureAnimation = z.strictObject({
	frametime: z.int().optional(),
	frames: z
		.array(
			z.union([
				z.int().min(0),
				z.strictObject({ index: z.int().min(0), time: z.int().optional() }),
			]),
		)
		.optional(),
	interpolate: z.boolean().optional(),
	width: z.int().optional(),
	height: z.int().optional(),
});
export type TextureAnimation = z.infer<typeof TextureAnimation>;

/**
 * `textures.jsonl.gz`: one block texture, `assets/<domain>/textures/blocks/<path>.png`, keyed `<domain>:<path>`
 * with the domain lowercased as the game does. The first jar that has it wins: the pack's jars by entry name,
 * then the vanilla client jar. `png` names an entry `<sha256>.png` of `textures.zip` (STORED): the texture as
 * `frames` square tiles of 16 px stacked top to bottom (alu's `tile_of` per frame). An animated texture (it has
 * an `animation` section) has `height / width` frames; any other texture is its top square. A file that does not
 * decode has `error` instead.
 */
export const TextureRecord = z.union([
	z.strictObject({
		texture: z.string().min(1),
		/** The jar it came from: its entry name in the client zip, or the vanilla jar's library name. */
		source: z.string().min(1),
		png: sha256,
		frames: z.int().min(1),
		/** The file's own size in pixels. */
		width: z.int().min(1),
		height: z.int().min(1),
		animation: TextureAnimation.optional(),
	}),
	z.strictObject({
		texture: z.string().min(1),
		source: z.string().min(1),
		error: z.string().min(1),
	}),
]);
export type TextureRecord = z.infer<typeof TextureRecord>;

/** The edge of one block texture tile in `textures.zip`, in pixels. */
export const TEXTURE_TILE = 16;

export interface RawStaticFile {
	/** The file name under `static/`; `.jsonl` files are written gzipped as `.jsonl.gz`. */
	file: string;
	record: z.ZodType;
}

/**
 * Each static collector's files with their record schemas (DESIGN §7). The collector ids are the `collectors`
 * rows of side `static`. `textures` also writes `textures.zip`, the PNGs its records name.
 */
export const RAW_STATIC_COLLECTORS = {
	quests: {
		file: "quests.jsonl",
		record: QuestRecord,
		lines: "questlines.json",
	},
	guide: { file: "guide.jsonl", record: GuideRecord },
	textures: {
		file: "textures.jsonl",
		record: TextureRecord,
		zip: "textures.zip",
	},
} as const satisfies Record<
	string,
	RawStaticFile & { lines?: string; zip?: string }
>;

export type RawStaticCollectorId = keyof typeof RAW_STATIC_COLLECTORS;
export type RawStaticRecord<Id extends RawStaticCollectorId> = z.infer<
	(typeof RAW_STATIC_COLLECTORS)[Id]["record"]
>;
