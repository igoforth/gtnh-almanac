import type { raw } from "@gtnh-almanac/schema";

export type Source =
	| {
			domain: string;
			side: raw.RawSide | "both";
			collector: raw.RawCollectorId;
	  }
	| { domain: string; side: "static"; collector: raw.RawStaticCollectorId };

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
		domain: "ore veins, small ores, underground fluids",
		side: "server",
		collector: "gregtech-veins",
	},
	{
		domain: "Thaumcraft recipes and essentia",
		side: "server",
		collector: "thaumcraft",
	},
	{ domain: "bees", side: "server", collector: "forestry-bees" },
	{ domain: "IC2 crops", side: "server", collector: "ic2-crops" },
	{ domain: "CropsNH crops", side: "server", collector: "cropsnh-crops" },
	{ domain: "mob drops", side: "server", collector: "kubatech-mobs" },
	{
		domain: "overclock variants",
		side: "server",
		collector: "gregtech-overclocks",
	},
	{
		domain: "tooltips (plain/Shift/Ctrl)",
		side: "client",
		collector: "tooltips",
	},
	{ domain: "block colours", side: "client", collector: "blocks" },
	{ domain: "multiblock structures", side: "client", collector: "structures" },
	{ domain: "item icons", side: "client", collector: "icons" },
	{ domain: "fluid icons", side: "client", collector: "fluid-icons" },
	{ domain: "quest book", side: "static", collector: "quests" },
	{ domain: "in-game guide", side: "static", collector: "guide" },
	{ domain: "block textures", side: "static", collector: "textures" },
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

/** The collectors each side (or the static stage) is expected to run, for `absent` rows when it did not run. */
export function expectedCollectors(side: raw.RawSide | "static"): string[] {
	return SOURCES.filter(
		(s) => s.side === side || (s.side === "both" && side !== "static"),
	).map((s) => s.collector);
}
