import { createHash } from "node:crypto";

export type Json =
	null | boolean | number | string | Json[] | { [key: string]: Json };

/**
 * Canonical JSON: object keys sorted by JavaScript string order, no whitespace.
 * Numbers must be safe integers, so every value has one spelling.
 */
export function canonicalJson(value: Json): string {
	if (value === null || typeof value === "boolean" || typeof value === "string")
		return JSON.stringify(value);
	if (typeof value === "number") {
		if (!Number.isSafeInteger(value))
			throw new RangeError(
				`canonical JSON holds safe integers only, got ${value}`,
			);
		return String(value);
	}
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	const keys = Object.keys(value).sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k] as Json)}`).join(",")}}`;
}

/** String order by UTF-16 code unit, the order every sorted key list in the dataset uses. */
export const compareStrings = (a: string, b: string): number =>
	a < b ? -1 : a > b ? 1 : 0;

export function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The first 16 hex characters (64 bits) of the sha256 of `text`. */
export function h16(text: string): string {
	return sha256Hex(text).slice(0, 16);
}
