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

/** `h16` of the member refs, sorted and joined with `\n` (DESIGN §6.2). */
export function choiceKey(memberRefs: readonly string[]): string {
	return h16([...memberRefs].sort().join("\n"));
}

/** Registry names whose NBT is identity even when NEI does not list the stack (DESIGN §6.1, Q10). */
export const NBT_IDENTITY_REGISTRIES: ReadonlySet<string> = new Set(
	nbtIdentity.registries,
);
