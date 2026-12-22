import type { z } from "zod";
import {
	BlockRecord,
	ChiselRecord,
	CraftingRecord,
	FluidIconRecord,
	FluidRecord,
	GtRecord,
	IconRecord,
	ModRecord,
	NameRecord,
	NaturalRecord,
	NeiItemRecord,
	NeiPageRecord,
	NeiRecipeRecord,
	OreRecord,
	OverclockRecord,
	SmeltingRecord,
	StructureRecord,
	ThaumcraftRecord,
	TooltipRecord,
	VeinRecord,
} from "./collectors.ts";

export * from "./collectors.ts";
export * from "./common.ts";
export * from "./run.ts";
export * from "./static.ts";

/** The game sides; the static stage writes `static/`, whose files are `RAW_STATIC_COLLECTORS`. */
export type RawSide = "server" | "client";

export interface RawCollector {
	record: z.ZodType;
	/** `names` writes one file per language: `names.<lang>.jsonl.gz`. */
	perLanguage?: true;
}

/** Every raw collector the builder reads, with its record schema: the exporter's contract (DESIGN §7). Which side runs each is `packages/build/src/sources.ts`. */
export const RAW_COLLECTORS = {
	mods: { record: ModRecord },
	fluids: { record: FluidRecord },
	oredict: { record: OreRecord },
	"gregtech-maps": { record: GtRecord },
	crafting: { record: CraftingRecord },
	smelting: { record: SmeltingRecord },
	"nei-items": { record: NeiItemRecord },
	names: { record: NameRecord, perLanguage: true },
	"nei-pages": { record: NeiPageRecord },
	"nei-recipes": { record: NeiRecipeRecord },
	chisel: { record: ChiselRecord },
	"gregtech-veins": { record: VeinRecord },
	thaumcraft: { record: ThaumcraftRecord },
	"forestry-bees": { record: NaturalRecord },
	"ic2-crops": { record: NaturalRecord },
	"cropsnh-crops": { record: NaturalRecord },
	"kubatech-mobs": { record: NaturalRecord },
	"gregtech-overclocks": { record: OverclockRecord },
	tooltips: { record: TooltipRecord, perLanguage: true },
	blocks: { record: BlockRecord },
	structures: { record: StructureRecord },
	icons: { record: IconRecord },
	"fluid-icons": { record: FluidIconRecord },
} as const satisfies Record<string, RawCollector>;

export type RawCollectorId = keyof typeof RAW_COLLECTORS;
export type RawRecord<Id extends RawCollectorId> = z.infer<
	(typeof RAW_COLLECTORS)[Id]["record"]
>;
