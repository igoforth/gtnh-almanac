import type { raw } from "@gtnh-almanac/schema";

export interface Source {
	domain: string;
	side: raw.RawSide | "both";
	collector: raw.RawCollectorId;
}

/**
 * Each domain's single source (DESIGN §4). The builder reads only these collectors; the other side's
 * overlapping rows feed gate G5 and never enter the dataset.
 */
export const SOURCES: readonly Source[] = [
	{ domain: "loaded mods", side: "both", collector: "mods" },
	{ domain: "ore dictionary", side: "server", collector: "oredict" },
	{ domain: "fluids", side: "server", collector: "fluids" },
	{ domain: "item catalog", side: "client", collector: "nei-items" },
	{ domain: "display names, en_US", side: "client", collector: "names" },
	{
		domain: "GT recipe maps, recipes, catalysts",
		side: "server",
		collector: "gregtech-maps",
	},
	{ domain: "vanilla/Forge crafting", side: "server", collector: "crafting" },
	{ domain: "furnace", side: "server", collector: "smelting" },
	{
		domain: "NEI pages and their catalysts",
		side: "client",
		collector: "nei-pages",
	},
	{
		domain: "recipes of every other NEI page",
		side: "client",
		collector: "nei-recipes",
	},
	{ domain: "Chisel groups", side: "server", collector: "chisel" },
	{
		domain: "tooltips (plain/Shift/Ctrl)",
		side: "client",
		collector: "tooltips",
	},
	{ domain: "block colours", side: "client", collector: "blocks" },
	{ domain: "multiblock structures", side: "client", collector: "structures" },
	{ domain: "item icons", side: "client", collector: "icons" },
	{ domain: "fluid icons", side: "client", collector: "fluid-icons" },
];

/**
 * NEI handler classes whose pages draw a registry family. Their pages and recipes are G5 input only.
 * GT pages are recognised by `nei-pages.gtMap` instead. Class names follow GTNH's NEI fork (unverified per release).
 */
export const REGISTRY_NEI_HANDLERS: Readonly<Record<string, string>> = {
	"codechicken.nei.recipe.ShapedRecipeHandler": "minecraft:crafting",
	"codechicken.nei.recipe.ShapelessRecipeHandler": "minecraft:crafting",
	"codechicken.nei.recipe.FurnaceRecipeHandler": "minecraft:smelting",
};

/** The collectors each side is expected to run, for `absent` rows when a side did not run. */
export function expectedCollectors(side: raw.RawSide): raw.RawCollectorId[] {
	return SOURCES.filter((s) => s.side === side || s.side === "both").map(
		(s) => s.collector,
	);
}
