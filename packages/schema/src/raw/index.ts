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

export interface RawCollector<Schema extends z.ZodType = z.ZodType> {
	sides: readonly RawSide[];
	record: Schema;
	/** `names` writes one file per language: `names.<lang>.jsonl.gz`. */
	perLanguage?: true;
}

/** Every raw collector the builder reads, with its record schema: the exporter's contract (DESIGN §7). */
export const RAW_COLLECTORS = {
	mods: { sides: ["server", "client"], record: ModRecord },
	fluids: { sides: ["server"], record: FluidRecord },
	oredict: { sides: ["server"], record: OreRecord },
	"gregtech-maps": { sides: ["server"], record: GtRecord },
	crafting: { sides: ["server"], record: CraftingRecord },
	smelting: { sides: ["server"], record: SmeltingRecord },
	"nei-items": { sides: ["client"], record: NeiItemRecord },
	names: { sides: ["client"], record: NameRecord, perLanguage: true },
	"nei-pages": { sides: ["client"], record: NeiPageRecord },
	"nei-recipes": { sides: ["client"], record: NeiRecipeRecord },
} as const satisfies Record<string, RawCollector>;

export type RawCollectorId = keyof typeof RAW_COLLECTORS;
export type RawRecord<Id extends RawCollectorId> = z.infer<
	(typeof RAW_COLLECTORS)[Id]["record"]
>;
