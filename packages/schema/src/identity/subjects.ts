import nbtIdentity from "../../data/nbt-identity.json" with { type: "json" };
import { h16 } from "../canonical.ts";

export const SUBJECT_KINDS = [
	"item",
	"stack",
	"fluid",
	"ore",
	"choice",
	"category",
] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/** Meta 32767: "any meta". It appears in ore members and wildcard choices, never as an `items` row. */
export const WILDCARD_META = 32767;

/** A persisted reference to a subject: `<kind>:<key>`. */
export function subjectRef(kind: SubjectKind, key: string): string {
	return `${kind}:${key}`;
}

/** `<registry>@<meta>`, registry name exactly as `Item.itemRegistry` spells it (DESIGN §6.1). */
export function itemKey(registry: string, meta: number): string {
	return `${registry}@${meta}`;
}

/** `<item key>#<h16 of the canonical NBT JSON>` (DESIGN §6.1). */
export function stackKey(item: string, canonicalNbtJson: string): string {
	return `${item}#${h16(canonicalNbtJson)}`;
}

/**
 * A choice member as it enters the choice key: its ref, plus `*<amount>` when the member's own amount
 * differs from the slot's (GT fluid alternatives such as 72 L solder or 144 L tin, DESIGN §6.2).
 */
export function choiceMemberRef(ref: string, amount: number | null): string {
	return amount === null ? ref : `${ref}*${amount}`;
}

/** `h16` of the member refs (`choiceMemberRef`), sorted and joined with `\n` (DESIGN §6.2). */
export function choiceKey(memberRefs: readonly string[]): string {
	return h16([...memberRefs].sort().join("\n"));
}

/** Registry names whose NBT is identity even when NEI does not list the stack (DESIGN §6.1, Q10). */
export const NBT_IDENTITY_REGISTRIES: ReadonlySet<string> = new Set(
	nbtIdentity.registries,
);

/** Item keys (`<registry>@<meta>`) with the same rule, where only one meta of a registry needs it. */
export const NBT_IDENTITY_ITEMS: ReadonlySet<string> = new Set(
	nbtIdentity.items,
);

/**
 * Item registries that stand for a fluid by its runtime id: NEI's fluid display and GT's (the latter's name
 * inferred from GT5U's `GT_Generic_Item` naming). The exporter resolves them to fluid names (DESIGN §6.2); the
 * builder leaves any that remain out of the item catalog, and gate G2 fails a slot that references one.
 */
export const FLUID_DISPLAY_REGISTRIES: ReadonlySet<string> = new Set([
	"NotEnoughItems:neiFluidDisplay",
	"gregtech:gt.GregTech_FluidDisplay",
]);
