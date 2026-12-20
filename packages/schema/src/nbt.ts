import { z } from "zod";
import { canonicalJson, type Json } from "./canonical.ts";

/**
 * Typed NBT JSON (DESIGN §6.1). A typed value is a one-key object naming its tag type; a compound maps
 * tag names to typed values. Longs are decimal strings; floats and doubles are IEEE-754 bits in hex.
 */
export type NbtValue =
	| { b: number }
	| { s: number }
	| { i: number }
	| { l: string }
	| { f: string }
	| { d: string }
	| { str: string }
	| { ba: string }
	| { ia: number[] }
	| { list: NbtValue[] }
	| { c: NbtCompound };
export type NbtCompound = { [name: string]: NbtValue };

const int = (min: number, max: number) => z.int().min(min).max(max);
const int32 = int(-2147483648, 2147483647);

export const NbtValue: z.ZodType<NbtValue> = z.lazy(() =>
	z.union([
		z.strictObject({ b: int(-128, 127) }),
		z.strictObject({ s: int(-32768, 32767) }),
		z.strictObject({ i: int32 }),
		z.strictObject({ l: z.string().regex(/^-?(0|[1-9]\d*)$/) }),
		z.strictObject({ f: z.string().regex(/^[0-9a-fA-F]{8}$/) }),
		z.strictObject({ d: z.string().regex(/^[0-9a-fA-F]{16}$/) }),
		z.strictObject({ str: z.string() }),
		z.strictObject({ ba: z.base64() }),
		z.strictObject({ ia: z.array(int32) }),
		z.strictObject({ list: z.array(NbtValue) }),
		z.strictObject({ c: NbtCompound }),
	]),
);
export const NbtCompound: z.ZodType<NbtCompound> = z.lazy(() =>
	z.record(z.string(), NbtValue),
);

function normalize(value: NbtValue): NbtValue {
	if ("f" in value) return { f: value.f.toLowerCase() };
	if ("d" in value) return { d: value.d.toLowerCase() };
	if ("list" in value) return { list: value.list.map(normalize) };
	if ("c" in value) return { c: normalizeCompound(value.c) };
	return value;
}

function normalizeCompound(compound: NbtCompound): NbtCompound {
	return Object.fromEntries(
		Object.entries(compound).map(([name, v]) => [name, normalize(v)]),
	);
}

/** Canonical NBT JSON: compound keys sorted, hex in lowercase, no whitespace. One spelling per tag. */
export function canonicalNbt(root: NbtCompound): string {
	return canonicalJson(normalizeCompound(root) as Json);
}
