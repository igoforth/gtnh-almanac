import { compareStrings } from "../canonical.ts";

// Quest and chapter ids (DESIGN §6.6): BetterQuesting's UUIDs as alu reads them, so ids match what the server
// reports (alu `shortId` in mod/.../world/Quests.java and `short_id` in tools/make-packdata.py).

/** Old quests are a number dressed up as a UUID: this prefix, then the number in hex. */
const LEGACY_PREFIX = "00000000-0000-0000-0000-";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A canonical UUID (lowercase, hyphenated) from its 128 bits. */
export function uuidFromBits(bits: bigint): string {
	const hex = BigInt.asUintN(128, bits).toString(16).padStart(32, "0");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The UUID BetterQuesting's two signed 64-bit halves (`questIDHigh`, `questIDLow`) stand for. */
export function uuidFromHalves(high: bigint, low: bigint): string {
	return uuidFromBits(
		(BigInt.asUintN(64, high) << 64n) | BigInt.asUintN(64, low),
	);
}

/**
 * A quest's or chapter's id: for a legacy UUID the trailing hex number without leading zeros (`47`, `1bc`, `0`),
 * else the whole lowercase UUID.
 */
export function questId(uuid: string): string {
	if (!UUID.test(uuid)) throw new Error(`not a canonical UUID: ${uuid}`);
	if (!uuid.startsWith(LEGACY_PREFIX)) return uuid;
	return uuid.slice(LEGACY_PREFIX.length).replace(/^0+/, "") || "0";
}

/** The UUID behind a quest id: the inverse of `questId`. */
export function questUuid(id: string): string {
	if (UUID.test(id)) return id;
	if (!/^[0-9a-f]{1,12}$/.test(id)) throw new Error(`not a quest id: ${id}`);
	return `${LEGACY_PREFIX}${id.padStart(12, "0")}`;
}

/**
 * The book's order of quest ids where nothing else orders them (alu `id_order`): legacy ids by their number,
 * then the UUID ones by text.
 */
export function compareQuestIds(a: string, b: string): number {
	const legacyA = a.length <= 12;
	const legacyB = b.length <= 12;
	if (legacyA !== legacyB) return legacyA ? -1 : 1;
	if (legacyA) {
		const d = BigInt(`0x${a}`) - BigInt(`0x${b}`);
		return d < 0n ? -1 : d > 0n ? 1 : 0;
	}
	return compareStrings(a, b);
}

/**
 * How the quest book's text and language files name a quest or chapter: its UUID's 16 bytes in URL-safe
 * base64 without padding (`[questlink]…[/questlink]`, `betterquesting.quest.<key>.name`).
 */
export function questLangKey(uuid: string): string {
	return Buffer.from(uuid.replaceAll("-", ""), "hex")
		.toString("base64url")
		.replace(/=+$/, "");
}

/**
 * The UUID a base64 quest reference names, or `null` when it does not decode to 16 bytes. Lenient the way alu's
 * reader is (Python's `urlsafe_b64decode`): both alphabets, padding optional, other characters ignored.
 */
export function uuidFromLangKey(text: string): string | null {
	const cleaned = text
		.trim()
		.replaceAll("-", "+")
		.replaceAll("_", "/")
		.replace(/[^A-Za-z0-9+/=]/g, "");
	const bytes = Buffer.from(cleaned, "base64");
	if (bytes.length !== 16) return null;
	return uuidFromBits(BigInt(`0x${bytes.toString("hex")}`));
}
