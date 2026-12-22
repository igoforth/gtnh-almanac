import { canonicalJson, h16, type Json } from "../canonical.ts";
import type { SubjectKind } from "./subjects.ts";

export const SLOT_SIDES = ["in", "out", "other"] as const;
export type SlotSide = (typeof SLOT_SIDES)[number];

export interface KeySlot {
	side: SlotSide;
	slot: number;
	kind: SubjectKind;
	key: string;
	amount: number;
	consumed: boolean;
	/** In 1/10000; `null` means always. */
	chance: number | null;
}

export interface RecipeContent {
	category: string;
	width: number | null;
	height: number | null;
	eut: number | null;
	ticks: number | null;
	special: number | null;
	/** Family fields that are part of identity; canonical JSON object or `null`. */
	extra: { [key: string]: Json } | null;
	slots: readonly KeySlot[];
}

/** Stored slot order: side `in`, `out`, `other`, then slot number. */
export function compareSlots(
	a: Pick<KeySlot, "side" | "slot">,
	b: Pick<KeySlot, "side" | "slot">,
): number {
	return (
		SLOT_SIDES.indexOf(a.side) - SLOT_SIDES.indexOf(b.side) || a.slot - b.slot
	);
}

/** The canonical content of a recipe; equal text means an exact duplicate. */
export function recipeContent(recipe: RecipeContent): string {
	const slots = [...recipe.slots]
		.sort(compareSlots)
		.map((s) => [
			s.side,
			s.slot,
			s.kind,
			s.key,
			s.amount,
			s.consumed ? 1 : 0,
			s.chance,
		]);
	return canonicalJson([
		"recipe",
		recipe.category,
		recipe.width,
		recipe.height,
		recipe.eut,
		recipe.ticks,
		recipe.special,
		recipe.extra,
		slots,
	]);
}

/** `h16` of the canonical content (DESIGN §6.4). */
export function recipeKey(recipe: RecipeContent): string {
	return recipeIdentity(recipe).key;
}

/** The canonical content and its key together; equal content means an exact duplicate. */
export function recipeIdentity(recipe: RecipeContent): {
	content: string;
	key: string;
} {
	const content = recipeContent(recipe);
	return { content, key: h16(content) };
}

/** The key of an entry the game names itself (DESIGN §6.5); its numbers may change while the key stays. */
export function naturalKey(category: string, natural: string): string {
	return h16(canonicalJson(["natural", category, natural]));
}

/**
 * The family key pairs a removed and an added recipe as `changed` across releases (DESIGN §6.7):
 * the category plus the sorted output and input refs, amounts excluded.
 */
export function familyKey(
	category: string,
	slots: readonly Pick<KeySlot, "side" | "kind" | "key">[],
): string {
	const refs = (side: SlotSide) =>
		slots
			.filter((s) => s.side === side)
			.map((s) => `${s.kind}:${s.key}`)
			.sort();
	return h16(canonicalJson(["family", category, refs("out"), refs("in")]));
}
