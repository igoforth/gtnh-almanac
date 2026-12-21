import { z } from "zod";

/*
 * The packdata contract: every file `emitPackdata` writes, as alu's `docs/PACKDATA.en.md` (fork @ 03f22a4)
 * describes it and its `brain/src/packdata/*` loaders read it. The schemas are strict, so a field the format
 * does not have fails here; the additive fields DESIGN §16 allows are marked as such. Cross-file rules (one
 * item ordering, handler keys, recipe order) are checked by `checkPackdata`.
 */

const text = z.string().min(1);
/** Item metas as the game stores them; 32767 is "any meta". */
const meta = z.int().min(0).max(32767);
const count = z.int().min(0);
const lines = z.array(z.string());
const rgb = z.tuple([
	z.int().min(0).max(255),
	z.int().min(0).max(255),
	z.int().min(0).max(255),
]);
const triple = z.tuple([z.int().min(0), z.int().min(0), z.int().min(0)]);
const sha1 = z.string().regex(/^[0-9a-f]{40}$/);

/** `items.jsonl` (PACKDATA "Items"): `name` in the display language, `en` only when it differs. */
export const ItemRow = z.strictObject({
	id: text,
	meta,
	name: text,
	en: text.optional(),
	ores: z.array(text).min(1).optional(),
	/** Other NBT variants under the same id + meta with names of their own. */
	variants: z.int().min(1).optional(),
});
export type ItemRow = z.infer<typeof ItemRow>;

/** A machine of a recipe page: the item `world.machines` reports, with its NBT name when that differs. */
const Machine = z.strictObject({ id: text, meta, name: text.optional() });
export type Machine = z.infer<typeof Machine>;

/** `handlers.json` (PACKDATA "handlers.json"): one recipe page. `read: "gregtech"` makes it a GregTech page. */
export const HandlerRow = z.strictObject({
	key: text,
	/** The NEI tab's title; the loader uses `key` when it is absent. */
	name: text.optional(),
	mod: text.optional(),
	class: text.optional(),
	machines: z.array(Machine).min(1).optional(),
	grid: z.literal(true).optional(),
	recipes: count,
	read: z.union([
		z.literal("gregtech"),
		z.literal("all"),
		z.string().regex(/^per item(, cut short)?$/),
	]),
});
export type HandlerRow = z.infer<typeof HandlerRow>;
export const HandlersFile = z.array(HandlerRow);

/** A pair of an `any` list: registry name and meta. */
const Pair = z.tuple([text, meta]);
const grid = z.int().min(0).max(8);
const chance = z.number().min(0).lt(1);

/** `{"id","meta","n"}`: exactly this item; `name` when the stack's NBT gives it a name of its own. */
const ItemSlot = z.strictObject({
	id: text,
	meta,
	n: count,
	g: grid.optional(),
	name: text.optional(),
});
/** `{"ore","n","any"}`: anything under the ore name; `any` uncapped (DESIGN §16), so `more` is absent. */
const OreSlot = z.strictObject({
	ore: text,
	n: count,
	any: z.array(Pair),
	more: z.int().min(1).optional(),
	g: grid.optional(),
});
/** `{"n","any"}`: any of these, not one ore name. */
const AnySlot = z.strictObject({
	n: count,
	any: z.array(Pair).min(1),
	more: z.int().min(1).optional(),
	g: grid.optional(),
});
export const InputSlot = z.union([ItemSlot, OreSlot, AnySlot]);
export type InputSlot = z.infer<typeof InputSlot>;

export const OutputSlot = z.union([
	ItemSlot.omit({ g: true }).extend({ chance: chance.optional() }),
	OreSlot.omit({ g: true }).extend({ chance: chance.optional() }),
	AnySlot.omit({ g: true }).extend({ chance: chance.optional() }),
]);
export type OutputSlot = z.infer<typeof OutputSlot>;

/** One fluid alternative of a GT fluid input (additive). */
const FluidAlternative = z.strictObject({ f: text, name: text, mb: count });
/** `{"f","name","mb"}`: registry name, display name, litres (= mB). */
export const FluidRow = z.strictObject({
	f: text,
	name: text,
	mb: count,
	/** Additive: chance to appear, 0–1, on a fluid output. */
	chance: chance.optional(),
	/** Additive: every fluid the slot accepts, this one first (GT `mAltFluidInputs`). */
	alt: z.array(FluidAlternative).min(2).optional(),
});
export type FluidRow = z.infer<typeof FluidRow>;

/** `recipes.jsonl` (PACKDATA "recipes.jsonl"). `key` is additive: the recipe's identity key (DESIGN §6.4, §16). */
export const RecipeRow = z.strictObject({
	h: text,
	key: z.string().regex(/^[0-9a-f]{16}$/),
	in: z.array(InputSlot),
	out: z.array(OutputSlot),
	other: z.array(OutputSlot).min(1).optional(),
	fin: z.array(FluidRow).min(1).optional(),
	fout: z.array(FluidRow).min(1).optional(),
	eut: z.int().min(0).optional(),
	ticks: z.int().min(0).optional(),
	special: z
		.int()
		.refine((v) => v !== 0, "special is omitted when 0")
		.optional(),
	fake: z.literal(true).optional(),
});
export type RecipeRow = z.infer<typeof RecipeRow>;

const StructurePart = z.strictObject({ id: text, meta, name: text.optional() });

/** `structures.jsonl` (PACKDATA "structures.jsonl"): one controller at the tiers this structure covers. */
export const StructureRow = z.strictObject({
	id: text,
	meta,
	name: text,
	tiers: z.array(z.int().min(1)).min(1),
	maxTier: z.int().min(1),
	size: z.tuple([z.int().min(1), z.int().min(1), z.int().min(1)]),
	controller: triple,
	facing: z.enum(["north", "south", "east", "west", "up", "down"]),
	blocks: z.array(StructurePart.extend({ n: z.int().min(1) })),
	palette: z.array(StructurePart).min(1),
	runs: z.array(z.int().min(0)),
	info: z.array(text).min(1).optional(),
	structureInfo: z.array(text).min(1).optional(),
});
export type StructureRow = z.infer<typeof StructureRow>;

/** `carving.jsonl` (PACKDATA "carving.jsonl"): one Chisel group; groups of one kind are not exported. */
export const CarvingRow = z.strictObject({
	group: text,
	ore: text.optional(),
	variants: z
		.array(z.strictObject({ id: text, meta, name: text.optional() }))
		.min(2),
});
export type CarvingRow = z.infer<typeof CarvingRow>;

/** `tooltips.jsonl` (PACKDATA "Item tooltips"): `shift` and `ctrl` only when they differ from `tip`. */
export const TooltipRow = z.strictObject({
	id: text,
	meta,
	tip: lines,
	shift: z.array(z.string()).min(1).optional(),
	ctrl: z.array(z.string()).min(1).optional(),
});
export type TooltipRow = z.infer<typeof TooltipRow>;

/** `blocks.jsonl` (PACKDATA "Block colors"): placed metas 0–15 only. */
export const BlockRow = z.strictObject({
	id: z.string().regex(/^[^:]+:.+$/),
	meta: z.int().min(0).max(15),
	name: text.optional(),
	en: text.optional(),
	color: rgb,
	top: rgb.optional(),
	tex: text,
	texTop: text.optional(),
	falls: z.literal(true).optional(),
	light: z.int().min(1).max(15).optional(),
});
export type BlockRow = z.infer<typeof BlockRow>;

/**
 * `icons/icons.json` (PACKDATA "Item icons"). `generatedAt` is the only version the brain's panel puts in its
 * immutable sheet URLs; the emitter writes a digest of the sheets there, so a re-emit stays byte-identical and
 * new pixels always get a new URL.
 */
export const IconsFile = z.strictObject({
	format: z.literal(1),
	generatedAt: text,
	cell: z.int().min(1).max(256),
	columns: z.int().min(1).max(1024),
	rows: z.int().min(1).max(1024),
	count: z.int().min(1),
	itemsSha1: sha1,
	files: z
		.array(z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*\.png$/))
		.min(1),
	missing: z.array(z.int().min(0)),
	failed: count,
	errors: z
		.array(z.tuple([z.int().min(0), text]))
		.min(1)
		.optional(),
});
export type IconsFile = z.infer<typeof IconsFile>;

/** `textures/atlas.json` (PACKDATA "Block textures"); `generatedAt` as for icons. */
export const AtlasFile = z.strictObject({
	format: z.literal(1),
	generatedAt: text,
	tile: z.int().min(1).max(256),
	columns: z.int().min(1).max(1024),
	rows: z.int().min(1).max(4096),
	tiles: z.record(text, z.int().min(0)),
	missing: z.array(text),
});
export type AtlasFile = z.infer<typeof AtlasFile>;

const QuestItem = z.strictObject({
	id: text,
	meta: meta.optional(),
	count: z.int().min(1),
	ore: text.optional(),
	nbt: z.record(z.string(), z.unknown()).optional(),
});
export type QuestItem = z.infer<typeof QuestItem>;

const QuestTask = z.strictObject({
	type: text,
	items: z.array(QuestItem).min(1).optional(),
	consume: z.boolean().optional(),
	anyOne: z.literal(true).optional(),
	ignoreNBT: z.literal(true).optional(),
	allow: z.array(z.enum(["craft", "smelt", "anvil"])).optional(),
	target: text.optional(),
	count: z.int().optional(),
	range: z.int().optional(),
	location: z
		.strictObject({
			name: text.optional(),
			dim: z.int().optional(),
			x: z.int().optional(),
			y: z.int().optional(),
			z: z.int().optional(),
			range: z.int().optional(),
			biome: z.int().optional(),
			structure: text.optional(),
			invert: z.literal(true).optional(),
		})
		.optional(),
	fluids: z
		.array(z.strictObject({ fluid: text, mb: count }))
		.min(1)
		.optional(),
});
export type QuestTask = z.infer<typeof QuestTask>;

const QuestReward = z.strictObject({
	type: text,
	items: z.array(QuestItem).min(1).optional(),
	quest: text.optional(),
	amount: z.int().optional(),
	levels: z.boolean().optional(),
});
export type QuestReward = z.infer<typeof QuestReward>;

const LOGIC = z.enum(["AND", "OR", "XOR", "NAND", "NOR", "XNOR"]);

/** `quests.jsonl` (PACKDATA "quests.jsonl"). */
export const QuestRow = z.strictObject({
	id: text,
	name: z.string(),
	en: text.optional(),
	desc: z.string(),
	descEn: text.optional(),
	lines: z.array(text),
	main: z.boolean(),
	pre: z.array(text),
	logic: LOGIC,
	taskLogic: LOGIC,
	tasks: z.array(QuestTask),
	rewards: z.array(QuestReward),
	/** Present only when not NORMAL: CHAIN, UNLOCKED, SECRET, HIDDEN, or whatever else BetterQuesting writes. */
	visibility: text
		.refine((v) => v !== "NORMAL", "visibility is omitted when NORMAL")
		.optional(),
	repeat: z.int().min(0).optional(),
	autoClaim: z.literal(true).optional(),
});
export type QuestRow = z.infer<typeof QuestRow>;

/** `questlines.json` (PACKDATA "questlines.json"): the chapters in book order. */
export const QuestLinesFile = z.strictObject({
	lines: z
		.array(
			z.strictObject({
				id: text,
				name: z.string(),
				en: text.optional(),
				desc: z.string(),
				descEn: text.optional(),
				quests: z.array(text),
			}),
		)
		.min(1),
});
export type QuestLinesFile = z.infer<typeof QuestLinesFile>;

const GuideItem = z.strictObject({
	id: text,
	meta: z.int().min(0).optional(),
	metas: z
		.array(z.union([z.int().min(0), z.tuple([z.int().min(0), z.int().min(0)])]))
		.min(1)
		.optional(),
});

/**
 * `guide.jsonl` (PACKDATA "guide.jsonl"): one page per line, sorted by book, language, path; body as written.
 * `lang` is the guide pack's folder spelling (`zh_cn`); `title` is absent when the page has none, and the brain
 * then shows the path.
 */
export const GuideRow = z.strictObject({
	book: text,
	lang: z.string().regex(/^[a-z]{2}_[a-z]{2}$/),
	path: text,
	title: text.optional(),
	parent: text.optional(),
	parentUnknown: z.literal(true).optional(),
	position: z.number().optional(),
	icon: GuideItem.optional(),
	items: z.array(GuideItem).optional(),
	quests: z.array(text).optional(),
	categories: z.array(text).optional(),
	author: z.string().optional(),
	date: z.string().optional(),
	text: z.string(),
});
export type GuideRow = z.infer<typeof GuideRow>;

/**
 * `meta.json`: one section per producer (PACKDATA "Overview"). The brain reads `quests.format` and
 * `tooltips.itemsSha1`; `almanac` is this emitter's own section: which build the files come from.
 */
export const MetaFile = z
	.object({
		almanac: z.strictObject({
			format: z.literal(1),
			release: text,
			buildKey: text.nullable(),
			contentHash: z.string().regex(/^[0-9a-f]{64}$/),
			imagesContentHash: z
				.string()
				.regex(/^[0-9a-f]{64}$/)
				.nullable(),
			schema: z.int().min(1),
			nameLang: text,
			files: z.array(text),
			skipped: z.array(z.strictObject({ file: text, reason: text })),
		}),
		quests: z
			.object({ format: z.literal(1) })
			.loose()
			.optional(),
		tooltips: z.object({ itemsSha1: sha1 }).loose().optional(),
	})
	.loose();
export type MetaFile = z.infer<typeof MetaFile>;
