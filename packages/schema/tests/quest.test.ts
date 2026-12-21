import { describe, expect, it } from "vitest";
import {
	compareQuestIds,
	questId,
	questLangKey,
	questUuid,
	uuidFromHalves,
	uuidFromLangKey,
} from "../src/identity/quest.ts";
import { raw } from "../src/index.ts";

// Golden values from Python's uuid and base64 modules, the way alu's make-packdata.py computes them: these ids
// are what the alu mod's server reports, so changing one breaks every persisted quest reference (DESIGN §6.6).

describe("quest ids", () => {
	it("read BetterQuesting's signed 64-bit halves as one UUID", () => {
		expect(uuidFromHalves(-8913744069829620558n, 1234567890123456789n)).toBe(
			"844c04fe-db0f-8cb2-1122-10f47de98115",
		);
		expect(uuidFromHalves(0n, 266n)).toBe(
			"00000000-0000-0000-0000-00000000010a",
		);
	});

	it("name legacy quests by their number in hex and others by the whole UUID", () => {
		expect(questId("00000000-0000-0000-0000-00000000010a")).toBe("10a");
		expect(questId("00000000-0000-0000-0000-000000000000")).toBe("0");
		expect(questId("844c04fe-db0f-8cb2-1122-10f47de98115")).toBe(
			"844c04fe-db0f-8cb2-1122-10f47de98115",
		);
		expect(() => questId("not-a-uuid")).toThrow();
	});

	it("turn back into the UUID", () => {
		for (const uuid of [
			"00000000-0000-0000-0000-00000000010a",
			"00000000-0000-0000-0000-000000000000",
			"844c04fe-db0f-8cb2-1122-10f47de98115",
		])
			expect(questUuid(questId(uuid))).toBe(uuid);
	});

	it("order legacy ids by number, then UUIDs by text, as UUID text order does", () => {
		const ids = [
			"844c04fe-db0f-8cb2-1122-10f47de98115",
			"10a",
			"0",
			"2",
			"10bdb3f9-5033-4bd7-9599-0169367c229a",
		];
		expect([...ids].sort(compareQuestIds)).toEqual([
			"0",
			"2",
			"10a",
			"10bdb3f9-5033-4bd7-9599-0169367c229a",
			"844c04fe-db0f-8cb2-1122-10f47de98115",
		]);
		const uuids = ids.map(questUuid);
		expect([...uuids].sort().map(questId)).toEqual(
			[...ids].sort(compareQuestIds),
		);
	});
});

describe("quest language keys", () => {
	it("are the UUID in URL-safe base64 without padding", () => {
		expect(questLangKey("844c04fe-db0f-8cb2-1122-10f47de98115")).toBe(
			"hEwE_tsPjLIRIhD0femBFQ",
		);
		expect(questLangKey("00000000-0000-0000-0000-00000000010a")).toBe(
			"AAAAAAAAAAAAAAAAAAABCg",
		);
	});

	it("decode with or without padding, in either alphabet", () => {
		expect(uuidFromLangKey("hEwE_tsPjLIRIhD0femBFQ")).toBe(
			"844c04fe-db0f-8cb2-1122-10f47de98115",
		);
		expect(uuidFromLangKey("EL2z-VAzS9eVmQFpNnwimg==")).toBe(
			"10bdb3f9-5033-4bd7-9599-0169367c229a",
		);
		expect(uuidFromLangKey("EL2z+VAzS9eVmQFpNnwimg")).toBe(
			"10bdb3f9-5033-4bd7-9599-0169367c229a",
		);
		expect(uuidFromLangKey("AAAA")).toBeNull();
	});
});

describe("static raw records", () => {
	const quest = {
		uuid: "00000000-0000-0000-0000-00000000010a",
		position: 0,
		name: "§9Motors",
		desc: "",
		main: true,
		autoClaim: false,
		pre: [],
		tasks: [
			{
				type: "bq_standard:retrieval",
				items: [{ r: "minecraft:log", m: 32767, n: 4, ore: "logWood" }],
				anyOne: false,
				ignoreNbt: true,
				consume: true,
				fluids: [],
			},
		],
		rewards: [{ type: "bq_standard:xp", items: [], amount: 5, levels: true }],
	};

	it("accept a quest and reject runtime-shaped or missing fields", () => {
		expect(raw.QuestRecord.safeParse(quest).success).toBe(true);
		expect(raw.QuestRecord.safeParse({ ...quest, uuid: "10a" }).success).toBe(
			false,
		);
		const { position: _position, ...unplaced } = quest;
		expect(raw.QuestRecord.safeParse(unplaced).success).toBe(false);
	});

	it("tell decoded textures from ones that failed", () => {
		const ok = {
			texture: "minecraft:stone",
			source: "com.mojang:minecraft:1.7.10:client",
			png: "0".repeat(64),
			frames: 1,
			width: 16,
			height: 16,
		};
		expect(raw.TextureRecord.safeParse(ok).success).toBe(true);
		expect(
			raw.TextureRecord.safeParse({
				texture: "a:b",
				source: "x.jar",
				error: "not a PNG file",
			}).success,
		).toBe(true);
		expect(raw.TextureRecord.safeParse({ ...ok, frames: 0 }).success).toBe(
			false,
		);
	});

	it("register a file and a schema for each static collector", () => {
		expect(Object.keys(raw.RAW_STATIC_COLLECTORS).sort()).toEqual([
			"guide",
			"quests",
			"textures",
		]);
	});
});
