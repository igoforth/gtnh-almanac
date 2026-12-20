import type { z } from "zod";
import {
	CraftingRecord,
	FluidRecord,
	GtRecord,
	ModRecord,
	NameRecord,
	NeiItemRecord,
	NeiPageRecord,
	NeiRecipeRecord,
	OreRecord,
	SmeltingRecord,
} from "./collectors.ts";

export * from "./collectors.ts";
export * from "./common.ts";
export * from "./run.ts";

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
} as const satisfies Record<string, RawCollector>;

export type RawCollectorId = keyof typeof RAW_COLLECTORS;
export type RawRecord<Id extends RawCollectorId> = z.infer<
	(typeof RAW_COLLECTORS)[Id]["record"]
>;
