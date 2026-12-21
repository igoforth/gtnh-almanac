import type { NbtCompound, NbtValue } from "@gtnh-almanac/schema";

/** The shortest decimal that is this float32 again, as Java's `Float.toString` writes it. */
function float32(bits: string): number {
	const value = Buffer.from(bits, "hex").readFloatBE(0);
	if (!Number.isFinite(value)) return value;
	for (let digits = 1; digits <= 9; digits++) {
		const candidate = Number(value.toPrecision(digits));
		if (Math.fround(candidate) === value) return candidate;
	}
	return value;
}

function plain(value: NbtValue): unknown {
	if ("b" in value) return value.b;
	if ("s" in value) return value.s;
	if ("i" in value) return value.i;
	if ("l" in value) {
		const n = Number(value.l);
		return Number.isSafeInteger(n) ? n : value.l;
	}
	if ("f" in value) return float32(value.f);
	if ("d" in value) return Buffer.from(value.d, "hex").readDoubleBE(0);
	if ("str" in value) return value.str;
	if ("ba" in value) return [...new Int8Array(Buffer.from(value.ba, "base64"))];
	if ("ia" in value) return value.ia;
	if ("list" in value) return value.list.map(plain);
	return untypedNbt(value.c);
}

/**
 * Typed NBT JSON (DESIGN §6.1) as alu writes quest items' `nbt` (make-packdata.py `untyped`): plain keys, lists
 * as arrays, numbers as numbers. A long beyond 2^53 stays a decimal string rather than lose digits.
 */
export function untypedNbt(compound: NbtCompound): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(compound).map(([name, v]) => [name, plain(v)]),
	);
}
