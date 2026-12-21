import { z } from "zod";
import { Extra, Slots, StackForm } from "./common.ts";

/** `mods` (both sides): `Loader.instance().getModList()`. */
export const ModRecord = z.strictObject({
	id: z.string().min(1),
	name: z.string(),
	version: z.string(),
});

/** `fluids` (server): `FluidRegistry`. */
export const FluidRecord = z.strictObject({
	name: z.string().min(1),
	mod: z.string().min(1).nullable(),
	temperature: z.int(),
	density: z.int(),
	viscosity: z.int(),
	luminosity: z.int(),
	gaseous: z.boolean(),
	color: z.int(),
	unlocalized: z.string().nullable(),
});

/** `oredict` (server): one record per ore name, members as registered (meta 32767 = any). */
export const OreRecord = z.strictObject({
	/** As registered; 2.9.3's dictionary holds an empty name, which the builder leaves out with a note. */
	ore: z.string(),
	members: z.array(
		z.strictObject({ r: z.string().min(1), m: z.int().min(0).max(32767) }),
	),
});

/** `gregtech-maps` (server): a map record, then the recipes that name it. */
export const GtMapRecord = z.strictObject({
	type: z.literal("map"),
	/** `RecipeMap.unlocalizedName` as this release spells it. */
	id: z.string().min(1),
	/** Catalysts in GregTech's order. */
	machines: z.array(
		z.strictObject({ stack: StackForm, multiblock: z.boolean() }),
	),
});
export const GtRecipeRecord = z.strictObject({
	type: z.literal("recipe"),
	map: z.string().min(1),
	/** Item inputs, then fluid inputs, then special items (with `consumed: false`). */
	in: Slots,
	/** Item outputs, then fluid outputs. */
	out: Slots,
	/** EU/t as recorded; negative values (generators) are clamped by the builder. */
	eut: z.int(),
	ticks: z.int().min(0),
	special: z.int(),
	/** `mFakeRecipe`. */
	fake: z.boolean(),
	/** `mHidden`. */
	hidden: z.boolean(),
	/** Family fields that are identity, e.g. `fusionStartupEu`. */
	extra: Extra.optional(),
});
export const GtRecord = z.discriminatedUnion("type", [
	GtMapRecord,
	GtRecipeRecord,
]);

/** `crafting` (server): `CraftingManager`. Shaped inputs are row-major over `width × height`. */
export const CraftingRecord = z.discriminatedUnion("shape", [
	z.strictObject({
		shape: z.literal("shaped"),
		width: z.int().min(1).max(3),
		height: z.int().min(1).max(3),
		in: Slots,
		out: StackForm,
	}),
	z.strictObject({ shape: z.literal("shapeless"), in: Slots, out: StackForm }),
]);

/** `smelting` (server): `FurnaceRecipes.smelting()`. */
export const SmeltingRecord = z.strictObject({ in: StackForm, out: StackForm });

/** `nei-items` (client): NEI's item list. `index` is the list position, for presentation only. */
export const NeiItemRecord = z.strictObject({
	index: z.int().min(0),
	stack: StackForm,
	maxStack: z.int().min(1),
	block: z.boolean(),
	mod: z.string().min(1).nullable(),
});

/** `names` (client), written as `names.<lang>.jsonl.gz`: display names with their unlocalized keys. */
export const NameRecord = z.union([
	z.strictObject({
		item: StackForm,
		name: z.string(),
		unlocalized: z.string(),
	}),
	z.strictObject({
		fluid: z.string().min(1),
		name: z.string(),
		unlocalized: z.string(),
	}),
]);

/** `nei-pages` (client): every handler. `index` joins `nei-recipes.page`; it is not identity. */
export const NeiPageRecord = z.strictObject({
	index: z.int().min(0),
	handlerId: z.string().min(1).optional(),
	handlerClass: z.string().min(1),
	overlay: z.string().min(1).optional(),
	/** The page title in English. */
	name: z.string(),
	mod: z.string().min(1).optional(),
	/** The GT recipe map the handler wraps, when it is a GT page. */
	gtMap: z.string().min(1).optional(),
	grid: z.boolean(),
	read: z.enum(["all", "per-item"]),
	truncated: z.boolean(),
	recipes: z.int().min(0),
	machines: z.array(StackForm),
});

/** `nei-recipes` (client): what each page draws, with full permutation lists and fluids resolved to names. */
export const NeiRecipeRecord = z.strictObject({
	page: z.int().min(0),
	in: Slots,
	out: Slots,
	other: Slots,
	eut: z.int().optional(),
	ticks: z.int().min(0).optional(),
	special: z.int().optional(),
	fake: z.boolean().optional(),
});

/** A registry name and meta. `blocks` and `chisel` write the item form; structure palettes write the world form. */
export const BlockRef = z.strictObject({
	r: z.string().min(1),
	m: z.int().min(0).max(32767),
});

/** A palette entry: the block as placed (world form), plus the item a player places to get it, when one exists. */
export const PaletteEntry = BlockRef.extend({ item: BlockRef.optional() });

const rgb = z.int().min(0).max(0xffffff);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** `chisel` (server): one Chisel carving group, from `CarvingUtils`. Groups with a single member are left out. */
export const ChiselRecord = z.strictObject({
	group: z.string().min(1),
	/** The ore name the group also accepts, when it has one. */
	ore: z.string().min(1).optional(),
	members: z.array(BlockRef).min(2),
});

/**
 * `tooltips` (client), written as `tooltips.<lang>.jsonl.gz`: the body of an item's tooltip as a player sees it
 * with the inventory open, colours and styles removed (alu's capture). Name line, key-hint line and mod line are
 * not part of it. `shift`/`ctrl` replace `plain` while the key is held; present only when they differ.
 */
export const TooltipRecord = z.strictObject({
	item: StackForm,
	plain: z.array(z.string()),
	shift: z.array(z.string()).optional(),
	ctrl: z.array(z.string()).optional(),
});

/** `blocks` (client): opaque full blocks with their average texture colours (alu's block table). */
export const BlockRecord = z.strictObject({
	block: BlockRef,
	/** Average side colour, 0xRRGGBB. */
	color: rgb,
	/** Average top colour, when it differs from the sides. */
	top: rgb.optional(),
	/** `<domain>:<path>` under `assets/<domain>/textures/blocks/`. */
	texture: z.string().min(1),
	textureTop: z.string().min(1).optional(),
	falls: z.boolean(),
	light: z.int().min(0).max(15),
});

/**
 * `structures` (client): one multiblock structure as StructureLib builds it in a dummy world, for the tiers it
 * covers (tiers with equal structures merge). `runs` encodes the box as `[paletteIndex, count, …]` over
 * `index = (y * sz + z) * sx + x`; palette entry 0 is air.
 */
export const StructureRecord = z.strictObject({
	controller: StackForm,
	tiers: z.array(z.int().min(1)).min(1),
	maxTier: z.int().min(1),
	size: z.tuple([z.int().min(1), z.int().min(1), z.int().min(1)]),
	origin: z.tuple([z.int().min(0), z.int().min(0), z.int().min(0)]),
	facing: z.enum(["north", "south", "east", "west", "up", "down"]),
	palette: z.array(PaletteEntry).min(1),
	runs: z.array(z.int().min(0)),
});

export const IconGap = z.enum(["blank", "magenta", "checkerboard", "error"]);

/**
 * `icons` (client): one line per item stack rendered. `png` names an entry `<sha256>.png` of the side's
 * `icons.zip` (STORED); a stack that could not be rendered usefully has `gap` instead.
 */
export const IconRecord = z.union([
	z.strictObject({ item: StackForm, png: sha256 }),
	z.strictObject({ item: StackForm, gap: IconGap }),
]);

/** `fluid-icons` (client): the same for fluids, by fluid name. */
export const FluidIconRecord = z.union([
	z.strictObject({ fluid: z.string().min(1), png: sha256 }),
	z.strictObject({ fluid: z.string().min(1), gap: IconGap }),
]);
