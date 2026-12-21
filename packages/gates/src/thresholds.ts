import { z } from "zod";
import thresholdsData from "../thresholds.json" with { type: "json" };

const ratio = z.number().min(0).max(1);

/** `packages/gates/thresholds.json`: the numbers and lists the gates judge by (DESIGN §14). */
export const Thresholds = z.strictObject({
	G1: z.strictObject({
		/**
		 * The sides that must have run. Every side that left a run.json is judged as well, so a server-only
		 * export passes until the client is listed here, and a client run that does happen is judged.
		 */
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
	}),
	G3: z.strictObject({
		/** Per category of S: the smallest share of S's recipes the candidate keeps. */
		categoryRecipes: ratio,
		/** The smallest share of S's items the candidate keeps. */
		items: ratio,
		/** How far English name coverage (items with an en_US name ÷ items) may fall below S's, as a fraction. */
		nameCoverageDrop: ratio,
		/** How far icon coverage (items, stacks and fluids with an icon ÷ all of them) may fall below S's. */
		iconCoverageDrop: ratio,
		/** How far tooltip coverage (items with a tooltip ÷ items) may fall below S's. */
		tooltipCoverageDrop: ratio,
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
		/**
		 * Categories whose recipes show an example the game picks per export, so their keys cannot survive a
		 * re-export. They are held to S's keys only when the raw input is S's.
		 */
		volatile: z.array(
			z.strictObject({
				category: z.string().min(1),
				reason: z.string().min(1),
			}),
		),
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
