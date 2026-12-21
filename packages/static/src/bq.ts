import type { NbtCompound, NbtValue } from "@gtnh-almanac/schema";

// BetterQuesting's files are NBT written as JSON: every key carries its tag type ("name:8", "questIDLow:4"), and a
// list (type 9) is an object keyed by position ("0:10", "1:10"). Numbers keep their source text, because quest ids
// are 64-bit halves that a double cannot hold.

/** A JSON number as the file spells it. */
export class BqNumber {
	readonly source: string;
	constructor(source: string) {
		this.source = source;
	}
}

export type BqValue =
	BqNumber | string | boolean | null | BqValue[] | { [key: string]: BqValue };
export type BqObject = { [key: string]: BqValue };

type Reviver = (
	key: string,
	value: unknown,
	context?: { source?: string },
) => unknown;

/** Parses BetterQuesting JSON, a byte-order mark allowed, numbers kept as `BqNumber`. */
export function parseBq(text: string): BqValue {
	const reviver: Reviver = (_key, value, context) =>
		typeof value === "number"
			? new BqNumber(context?.source ?? String(value))
			: value;
	return JSON.parse(
		text.charCodeAt(0) === 0xfeff ? text.slice(1) : text,
		reviver as Parameters<typeof JSON.parse>[1],
	) as BqValue;
}

/** `name:8` → `["name", "8"]`; a key without a numeric type keeps its whole text and type `""`. */
export function splitKey(key: string): [string, string] {
	const colon = key.lastIndexOf(":");
	if (colon >= 0 && /^\d+$/.test(key.slice(colon + 1)))
		return [key.slice(0, colon), key.slice(colon + 1)];
	return [key, ""];
}

export const isObject = (v: BqValue | undefined): v is BqObject =>
	typeof v === "object" &&
	v !== null &&
	!Array.isArray(v) &&
	!(v instanceof BqNumber);

/** A tag of a compound: its value and NBT type id (`""` when the key names none). */
export interface Tag {
	type: string;
	value: BqValue;
}

/** A compound's tags by plain name; a name that repeats keeps its last tag, as alu's reader does. */
export class Compound {
	readonly tags = new Map<string, Tag>();

	constructor(object: BqObject) {
		for (const [key, value] of Object.entries(object)) {
			const [name, type] = splitKey(key);
			this.tags.set(name, { type, value });
		}
	}

	static of(value: BqValue | undefined): Compound | undefined {
		return isObject(value) ? new Compound(value) : undefined;
	}

	has(name: string): boolean {
		return this.tags.has(name);
	}

	value(name: string): BqValue | undefined {
		return this.tags.get(name)?.value;
	}

	compound(name: string): Compound | undefined {
		return Compound.of(this.value(name));
	}

	/** A string tag's text. */
	string(name: string): string | undefined {
		const v = this.value(name);
		return typeof v === "string" ? v : undefined;
	}

	/** An integer tag's value (a JSON number written without fraction or exponent). */
	int(name: string): number | undefined {
		return intOf(this.value(name));
	}

	/** A 64-bit tag's exact value; missing counts as 0, as alu's `uuid_of` takes it. */
	long(name: string): bigint {
		const v = this.value(name);
		return v instanceof BqNumber && INTEGER.test(v.source)
			? BigInt(v.source)
			: 0n;
	}

	/** Python truthiness of the tag's plain value: alu reads flags as `raw.get(key)`. */
	truthy(name: string): boolean {
		return truthy(this.value(name));
	}

	/** A list tag's elements in position order: an object keyed `<position>:<type>`, or a plain array. */
	list(name: string): Tag[] {
		return listOf(this.value(name));
	}
}

const INTEGER = /^-?\d+$/;

export function intOf(v: BqValue | undefined): number | undefined {
	return v instanceof BqNumber && INTEGER.test(v.source)
		? Number(v.source)
		: undefined;
}

export function truthy(v: BqValue | undefined): boolean {
	if (v === undefined || v === null) return false;
	if (v instanceof BqNumber) return Number(v.source) !== 0;
	if (typeof v === "string") return v.length > 0;
	if (typeof v === "boolean") return v;
	if (Array.isArray(v)) return v.length > 0;
	return Object.keys(v).length > 0;
}

/** Elements of a list value, ordered by the position in their keys (alu's `untyped`); unnumbered keys last. */
export function listOf(v: BqValue | undefined): Tag[] {
	if (Array.isArray(v)) return v.map((value) => ({ type: "", value }));
	if (!isObject(v)) return [];
	const position = (name: string) =>
		/^\d+$/.test(name) ? Number(name) : 2 ** 30;
	return Object.entries(v)
		.map(([key, value], i) => {
			const [name, type] = splitKey(key);
			return { tag: { type, value }, at: position(name), i };
		})
		.sort((a, b) => a.at - b.at || a.i - b.i)
		.map((e) => e.tag);
}

const bits = (write: (b: Buffer) => void, size: number) => {
	const b = Buffer.alloc(size);
	write(b);
	return b.toString("hex");
};

/** One tag as typed NBT (DESIGN §6.1). Throws on a tag the typed form cannot hold. */
function nbtValue(type: string, value: BqValue): NbtValue {
	const number = () => {
		if (!(value instanceof BqNumber))
			throw new Error(`type ${type} holds no number`);
		return value.source;
	};
	const integer = (min: number, max: number) => {
		const n = Number(number());
		if (!Number.isInteger(n) || n < min || n > max)
			throw new Error(`type ${type} value ${number()} is out of range`);
		return n;
	};
	const array = () => {
		if (!Array.isArray(value)) throw new Error(`type ${type} holds no array`);
		return value.map((v) => {
			const n = intOf(v);
			if (n === undefined) throw new Error(`type ${type} holds a non-integer`);
			return n;
		});
	};
	switch (type) {
		case "1":
			return { b: integer(-128, 127) };
		case "2":
			return { s: integer(-32768, 32767) };
		case "3":
			return { i: integer(-2147483648, 2147483647) };
		case "4": {
			const text = number();
			if (!INTEGER.test(text))
				throw new Error(`long ${text} is not an integer`);
			return { l: BigInt.asIntN(64, BigInt(text)).toString() };
		}
		case "5":
			return { f: bits((b) => b.writeFloatBE(Number(number())), 4) };
		case "6":
			return { d: bits((b) => b.writeDoubleBE(Number(number())), 8) };
		case "7":
			return {
				ba: Buffer.from(Int8Array.from(array()).buffer).toString("base64"),
			};
		case "8":
			if (typeof value !== "string") throw new Error("type 8 holds no string");
			return { str: value };
		case "9":
			return { list: listOf(value).map((t) => nbtValue(t.type, t.value)) };
		case "10":
			if (!isObject(value)) throw new Error("type 10 holds no object");
			return { c: nbtCompound(value) };
		case "11":
			return { ia: array() };
		default:
			throw new Error(`unsupported NBT type '${type}'`);
	}
}

/** A compound object of BetterQuesting JSON as typed NBT. Throws on a tag the typed form cannot hold. */
export function nbtCompound(object: BqObject): NbtCompound {
	const out: NbtCompound = {};
	for (const [key, value] of Object.entries(object)) {
		const [name, type] = splitKey(key);
		out[name] = nbtValue(type, value);
	}
	return out;
}
