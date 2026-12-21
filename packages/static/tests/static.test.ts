import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { raw } from "@gtnh-almanac/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { Compound, parseBq } from "../src/bq.ts";
import { decodePng, encodePng, tileOf } from "../src/png.ts";
import { readStatic } from "../src/read.ts";
import { Zip } from "../src/zip.ts";
import { FULL_UUID, tempDir, writePack } from "./pack.ts";

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);
const jsonl = async <T>(path: string, schema: { parse(v: unknown): T }) =>
	gunzipSync(await readFile(path))
		.toString("utf8")
		.split("\n")
		.filter((l) => l !== "")
		.map((l) => schema.parse(JSON.parse(l)));

const uuid0 = "00000000-0000-0000-0000-000000000000";
const uuid1bc = "00000000-0000-0000-0000-0000000001bc";

describe("readStatic on a synthetic client pack", () => {
	let out: string;
	let run: raw.StaticRun;
	beforeAll(async () => {
		const pack = await writePack();
		out = await tempDir("out");
		run = await readStatic(pack.zip, out, {
			release: "9.9.9",
			tree: "test",
			minecraftJar: pack.jar,
		});
	});

	it("writes run.json, every file and the done marker", async () => {
		expect(
			raw.StaticRun.parse(
				JSON.parse(await readFile(join(out, "run.json"), "utf8")),
			),
		).toEqual(run);
		for (const file of [
			"quests.jsonl.gz",
			"questlines.json",
			"guide.jsonl.gz",
			"textures.jsonl.gz",
			"textures.zip",
			"done",
		])
			expect(await exists(join(out, file))).toBe(true);
		expect(run).toMatchObject({
			side: "static",
			release: "9.9.9",
			reader: { tree: "test" },
			minecraft: { name: "com.mojang:minecraft:1.7.10:client" },
			status: "ok",
		});
		expect(run.collectors.map((c) => [c.id, c.status, c.rows])).toEqual([
			["quests", "complete", 3],
			["guide", "complete", 2],
			["textures", "complete", 3],
		]);
	});

	it("reads quests with their ids, prerequisites, tasks and rewards as written", async () => {
		const quests = await jsonl(join(out, "quests.jsonl.gz"), raw.QuestRecord);
		expect(quests.map((q) => q.uuid)).toEqual([uuid0, uuid1bc, FULL_UUID]);
		const [q0, q1, q2] = quests as [
			raw.QuestRecord,
			raw.QuestRecord,
			raw.QuestRecord,
		];
		expect(q0).toMatchObject({
			position: 0,
			name: "§9§lYour First Night",
			main: true,
			logic: "AND",
			taskLogic: "OR",
			visibility: "NORMAL",
			repeat: -1,
			icon: { r: "minecraft:bed", m: 0, n: 1 },
			pre: [],
		});
		expect(q0.tasks[0]).toEqual({
			type: "bq_standard:retrieval",
			items: [
				{ r: "minecraft:log", m: 32767, n: 4, ore: "logWood" },
				{
					r: "minecraft:enchanted_book",
					m: 0,
					n: 0,
					nbt: {
						StoredEnchantments: {
							list: [{ c: { id: { s: 16 }, lvl: { s: 5 } } }],
						},
						Seed: { l: "-9223372036854775808" },
						Scale: { f: "3dcccccd" },
					},
				},
			],
			anyOne: true,
			ignoreNbt: false,
			consume: true,
			fluids: [],
		});
		expect(q0.rewards).toEqual([
			{ type: "bq_standard:xp", items: [], amount: 5, levels: true },
		]);
		expect(q1.pre).toEqual([uuid0]);
		expect(q1.tasks[0]?.location).toEqual({
			name: "§cNether",
			dim: -1,
			x: 10,
			y: 64,
			z: -20,
			range: -1,
			biome: -1,
			structure: "",
			invert: false,
		});
		expect(q1.rewards[0]?.items.map((i) => i.r)).toEqual([
			"minecraft:diamond",
			"minecraft:emerald",
		]);
		expect(q2.pre).toEqual([uuid1bc, "00000000-0000-0000-0000-000000000999"]);
		expect(q2.tasks[0]).toMatchObject({
			type: "bq_standard:hunt",
			target: "Zombie",
			count: 0,
			range: 8,
		});
		expect(q2.tasks[1]).toMatchObject({
			consume: false,
			fluids: [{ f: "water", l: 1000 }],
		});
		expect(q2.rewards[0]).toMatchObject({
			type: "bq_standard:questcompletion",
			quest: uuid0,
		});
	});

	it("reads chapters in the book's order with their entries as written", async () => {
		const file = raw.QuestLinesFile.parse(
			JSON.parse(await readFile(join(out, "questlines.json"), "utf8")),
		);
		expect(
			file.lines.map((l) => [l.order, l.name, l.quests.map((q) => q.uuid)]),
		).toEqual([
			[0, "Nether", [FULL_UUID, uuid1bc]],
			[1, "Tier 0", [uuid1bc, uuid0]],
		]);
	});

	it("reads guide pages with their front matter the way alu does", async () => {
		const pages = await jsonl(join(out, "guide.jsonl.gz"), raw.GuideRecord);
		expect(pages).toEqual([
			{
				pack: "DefaultGuide.zip",
				book: "gregtech",
				lang: "en_us",
				path: "index.md",
				title: "GregTech",
				position: 10,
				items: [{ id: "gregtech:gt.blockmachines", meta: 1002 }],
				quests: [],
				categories: [],
				text: '# Heading\n\nBody <ItemLink id="x"/>',
			},
			{
				pack: "DefaultGuide.zip",
				book: "gregtech",
				lang: "en_us",
				path: "machines/ebf.md",
				title: "Electric Blast Furnace",
				parent: "../index.md",
				icon: { id: "gregtech:gt.blockmachines", meta: 1000 },
				items: [
					{ id: "gregtech:gt.metaitem.01", metas: [516, 517, [520, 536]] },
				],
				quests: ["AAAAAAAAAAAAAAAAAAAAAA=="],
				categories: ["multiblocks"],
				author: "Someone",
				date: "2026-05-27",
				text: "# Electric Blast Furnace\n\nHot.",
			},
		]);
		const guide = run.collectors.find((c) => c.id === "guide");
		expect(guide?.notes).toEqual([
			"DefaultGuide.zip: version 0.1.0",
			"not taken: 1 png",
		]);
	});

	it("tiles every block texture, one 16 px tile per animation frame, vanilla last", async () => {
		const records = await jsonl(
			join(out, "textures.jsonl.gz"),
			raw.TextureRecord,
		);
		expect(
			records.map((r) =>
				"png" in r ? [r.texture, r.frames, r.width, r.height] : r,
			),
		).toEqual([
			["minecraft:stone", 1, 8, 8],
			["testmod:anim", 2, 16, 32],
			["testmod:plain", 1, 32, 32],
		]);
		const anim = records[1] as Extract<raw.TextureRecord, { png: string }>;
		expect(anim.animation).toEqual({ frametime: 2, frames: [0, 1, 1] });
		expect(records[0]?.source).toBe("com.mojang:minecraft:1.7.10:client");
		expect(records[2]?.source).toBe(
			"GT New Horizons 9.9.9/.minecraft/mods/testmod-1.0.jar",
		);

		const zip = await Zip.open(join(out, "textures.zip"));
		try {
			for (const r of records) {
				if (!("png" in r)) continue;
				const png = await zip.read(`${r.png}.png`);
				expect(createHash("sha256").update(png).digest("hex")).toBe(r.png);
				const image = decodePng(png);
				expect([image.width, image.height]).toEqual([16, 16 * r.frames]);
			}
			const strip = decodePng(await zip.read(`${anim.png}.png`));
			// Frame 0 is grey 10, frame 1 grey 20.
			expect([...strip.pixels.subarray(0, 4)]).toEqual([10, 10, 10, 255]);
			expect([...strip.pixels.subarray(16 * 16 * 4, 16 * 16 * 4 + 4)]).toEqual([
				20, 20, 20, 255,
			]);
		} finally {
			zip.close();
		}
	});
});

describe("readStatic layouts and absences", () => {
	it("writes the same bytes from the same pack (G6)", async () => {
		const pack = await writePack();
		const [a, b] = [await tempDir("a"), await tempDir("b")];
		for (const dir of [a, b])
			await readStatic(pack.zip, dir, {
				release: "9.9.9",
				tree: "t",
				minecraftJar: pack.jar,
			});
		for (const file of [
			"quests.jsonl.gz",
			"questlines.json",
			"guide.jsonl.gz",
			"textures.jsonl.gz",
			"textures.zip",
		])
			expect(
				(await readFile(join(a, file))).equals(await readFile(join(b, file))),
			).toBe(true);
	});

	it("reads the directory layout alu read from 2.9.0 into the same records", async () => {
		const single = await writePack();
		const directory = await writePack({ quests: "directory" });
		const [a, b] = [await tempDir("single"), await tempDir("directory")];
		await readStatic(single.zip, a, {
			release: "9.9.9",
			tree: "t",
			minecraftJar: single.jar,
		});
		await readStatic(directory.zip, b, {
			release: "9.9.9",
			tree: "t",
			minecraftJar: directory.jar,
		});
		const quests = (dir: string) =>
			jsonl(join(dir, "quests.jsonl.gz"), raw.QuestRecord);
		expect(await quests(b)).toEqual(await quests(a));
		const lines = async (dir: string) =>
			JSON.parse(await readFile(join(dir, "questlines.json"), "utf8"));
		expect(await lines(b)).toEqual(await lines(a));
	});

	it("reports collectors absent when the pack has no quest book or guide, and textures partial without the vanilla jar", async () => {
		const pack = await writePack({ quests: "none", guide: false });
		const out = await tempDir("bare");
		const run = await readStatic(pack.zip, out, {
			release: "9.9.9",
			tree: "t",
		});
		expect(run.collectors.map((c) => [c.id, c.status])).toEqual([
			["quests", "absent"],
			["guide", "absent"],
			["textures", "partial"],
		]);
		expect(run.minecraft).toBeNull();
		expect(await exists(join(out, "quests.jsonl.gz"))).toBe(false);
		expect(await exists(join(out, "done"))).toBe(true);
	});

	it("refuses a vanilla jar other than the one the pack names", async () => {
		const pack = await writePack();
		await expect(
			readStatic(pack.zip, await tempDir("wrong"), {
				release: "9.9.9",
				tree: "t",
				minecraftJar: pack.zip,
			}),
		).rejects.toThrow(/sha1/);
	});
});

describe("BetterQuesting JSON", () => {
	it("keeps 64-bit numbers exact and reads typed keys by name", () => {
		const doc = Compound.of(
			parseBq(
				'﻿{"questIDHigh:4": -8913744069829620558, "name:8": "x", "list:9": {"1:8": "b", "0:8": "a"}}',
			),
		);
		expect(doc?.long("questIDHigh")).toBe(-8913744069829620558n);
		expect(doc?.string("name")).toBe("x");
		expect(doc?.list("list").map((t) => t.value)).toEqual(["a", "b"]);
	});
});

describe("PNG", () => {
	it("reads what it writes", () => {
		const pixels = Uint8Array.from(
			{ length: 3 * 2 * 4 },
			(_, i) => (i * 37) & 255,
		);
		expect(decodePng(encodePng({ width: 3, height: 2, pixels }))).toEqual({
			width: 3,
			height: 2,
			pixels,
		});
	});

	it("shrinks by averaging, weighted by opacity, and samples to the nearest pixel otherwise", () => {
		// 2×2 → 1×1: one opaque red pixel among three clear ones keeps its colour, at a quarter of the opacity.
		const quad = new Uint8Array(16);
		quad.set([255, 0, 0, 255], 0);
		expect([...tileOf({ width: 2, height: 2, pixels: quad }, 1)]).toEqual([
			255, 0, 0, 64,
		]);
		// 3×3 → 2×2 is not a whole multiple: pixels (0,0), (1,0), (0,1), (1,1) by nearest sampling.
		const grid = Uint8Array.from({ length: 36 }, (_, i) => i);
		expect([...tileOf({ width: 3, height: 3, pixels: grid }, 2)]).toEqual([
			0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15, 16, 17, 18, 19,
		]);
	});
});
