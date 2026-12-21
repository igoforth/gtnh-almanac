import { z } from "zod";
import thresholdsData from "../thresholds.json" with { type: "json" };

const ratio = z.number().min(0).max(1);

/** `packages/gates/thresholds.json`: the numbers and lists the gates judge by (DESIGN §14). */
export const Thresholds = z.strictObject({
	G1: z.strictObject({
		/** The sides whose collectors are judged; a side not listed is ignored. */
		sides: z.array(z.enum(["server", "client", "static"])).min(1),
		/**
		 * Collector → the mod it reads. Such a collector may be `absent` when its mod is not loaded on its side.
		 * A key ending in `*` matches every collector id with that prefix; the longest match wins. A collector with
		 * no entry is always required.
		 */
		collectorMods: z.record(z.string().min(1), z.string().min(1)),
		/** Collectors allowed to be `partial`, provided a category of their source is marked `truncated`. */
		partialTolerant: z.array(z.string().min(1)),
	}),
	G2: z.strictObject({
		/** The largest share of a `nei-*` collector's rows that may fail their schema; other collectors allow none. */
		neiInvalidRatio: ratio,
		/** Item registries that stand for a fluid by its runtime id; no slot may reference them. */
		fluidDisplayRegistries: z.array(z.string().min(1)),
	}),
	G3: z.strictObject({
		/** Per category of S: the smallest share of S's recipes the candidate keeps. */
		categoryRecipes: ratio,
		/** The smallest share of S's items the candidate keeps. */
		items: ratio,
	}),
	G4: z.strictObject({
		/** The largest relative change of the total recipe count against P. */
		recipesChange: ratio,
		/** How many of P's categories may be missing. */
		missingCategories: z.int().min(0),
		/** The largest relative change of the item count against P. */
		itemsChange: ratio,
	}),
	G7: z.strictObject({
		/** Per category of S: the smallest share of S's recipe keys still present, when the pack is unchanged. */
		categoryKeys: ratio,
	}),
});
export type Thresholds = z.infer<typeof Thresholds>;

export function readThresholds(): Thresholds {
	const parsed = Thresholds.safeParse(thresholdsData);
	if (!parsed.success)
		throw new Error(
			`packages/gates/thresholds.json is invalid: ${z.prettifyError(parsed.error)}`,
		);
	return parsed.data;
}
