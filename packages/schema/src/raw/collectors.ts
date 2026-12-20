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
