import { canonicalJson, compareStrings, h16, type Json } from "../canonical.ts";

/**
 * One slot as gate G5 compares it: the refs (`<kind>:<key>`) of what can fill it, and its amount. An item,
 * stack or fluid slot has one ref; an ore or choice slot has the refs of its members.
 */
export interface ComparisonSlot {
	refs: readonly string[];
	amount: number;
}

export interface RecipeComparison {
	/** The canonical GT map id (DESIGN §6.3), e.g. `gt.recipe.assembler`. */
	map: string;
	ins: readonly ComparisonSlot[];
	outs: readonly ComparisonSlot[];
	eut: number | null;
	ticks: number | null;
}

const side = (slots: readonly ComparisonSlot[]): Json[] =>
	slots
		.map((s) => [[...new Set(s.refs)].sort(compareStrings), s.amount] as Json)
		.sort((a, b) => compareStrings(canonicalJson(a), canonicalJson(b)));

/**
 * The comparison key (DESIGN §6.4), for gate G5 only and never stored as identity:
 * `h16(canonicalJSON(["cmp", map, ins, outs, eut, ticks]))`. Each slot enters as `[refs, amount]` with its refs
 * sorted and deduplicated, and each side is sorted by the canonical text of its entries. So an ore or choice
 * slot compares by its member set, a set of one equals that member, and slot order, chances, consumed flags
 * and per-member amounts do not count, because NEI GT pages lack them.
 */
export function comparisonKey(recipe: RecipeComparison): string {
	return h16(
		canonicalJson([
			"cmp",
			recipe.map,
			side(recipe.ins),
			side(recipe.outs),
			recipe.eut,
			recipe.ticks,
		]),
	);
}
