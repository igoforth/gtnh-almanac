import { createHash } from "node:crypto";
import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PNG } from "pngjs";
import { beforeAll, describe, expect, it } from "vitest";
import {
	AtlasFile,
	checkPackdata,
	emitPackdata,
	type GuideRow,
	QuestLinesFile,
	type QuestRow,
} from "../src/index.ts";
import {
	type Built,
	buildFixture,
	json,
	jsonLines,
	tempDir,
} from "./helpers.ts";

/** The fixture's quest whose id is a whole UUID, not a legacy number. */
const HUNTER = "844c04fe-db0f-8cb2-1122-10f47de98115";
const LATE = "ffffffff-0000-4000-8000-000000000001";

/** A `width × height` PNG whose top `split` rows are `top` and the rest `bottom`. */
function png(
	width: number,
	height: number,
	top: [number, number, number, number],
	bottom = top,
	split = height,
): Buffer {
	const image = new PNG({ width, height });
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++)
			image.data.set(y < split ? top : bottom, (y * width + x) * 4);
	return PNG.sync.write(image, { colorType: 6 });
}

/**
 * The fixture build, which has a static stage, plus the few rows its static fixture lacks: quests in no chapter,
 * a zh_CN text, and an animated vanilla texture. Nothing replaces a fixture row.
 */
async function withExtraRows(fixture: Built): Promise<Built> {
	const dir = await tempDir("static");
	const data = join(dir, "data.sqlite");
	const images = join(dir, "images.sqlite");
	await copyFile(fixture.data, data);
	await copyFile(fixture.images, images);

	const db = new DatabaseSync(data);
	db.exec(`
		INSERT INTO quests VALUES
			('${LATE}', 0, NULL, 'AND', 'AND', NULL, 0, NULL),
			('abc', 0, NULL, 'AND', 'AND', NULL, 0, NULL),
			('5', 0, 'NORMAL', 'NAND', 'OR', NULL, 0, NULL);
		INSERT INTO quest_text VALUES
			('${LATE}', 'en_US', 'Late', '', 'pack'),
			('abc', 'en_US', 'Abc', '', 'pack'),
			('5', 'en_US', 'Five', '', 'pack'),
			('0', 'zh_CN', '第一步', '见 [questlink]1[/questlink]。', 'translations');
		INSERT INTO quest_line_text VALUES ('1', 'zh_CN', '第0阶', '', 'translations');
	`);
	db.close();

	const img = new DatabaseSync(images);
	// Frames stacked top to bottom, as the build stores an animation: the first red, the second blue.
	const water = png(16, 32, [255, 0, 0, 255], [0, 0, 255, 255], 16);
	const sha = createHash("sha256").update(water).digest("hex");
	img.prepare("INSERT INTO images VALUES (?, ?, 16, 32)").run(sha, water);
	img
		.prepare(
			"INSERT INTO block_textures VALUES ('minecraft:water_still', ?, 2)",
		)
		.run(sha);
	img.close();
	return { data, images };
}

let built: Built;
let out: string;
let quests: QuestRow[];

beforeAll(async () => {
	built = await withExtraRows(await buildFixture());
	out = await tempDir("static-out");
	emitPackdata({ dataPath: built.data, imagesPath: built.images, outDir: out });
	quests = await jsonLines<QuestRow>(join(out, "quests.jsonl"));
});

describe("the quest book", () => {
	it("conforms to the contract and is listed in meta.json", async () => {
		expect(checkPackdata(out).errors).toEqual([]);
		const meta = await json<{ quests: Record<string, unknown> }>(
			join(out, "meta.json"),
		);
		expect(meta.quests).toMatchObject({
			format: 1,
			lang: "en_US",
			quests: 6,
			lines: 2,
			translated: 6,
		});
	});

	it("puts quests in book order: chapter by chapter in chapter order, then the rest by id", () => {
		// Chapter 2 comes first in the book (ordinal 0); quest 1 is in both chapters and is placed once.
		expect(quests.map((q) => q.id)).toEqual([
			"1",
			HUNTER,
			"0",
			"5",
			"abc",
			LATE,
		]);
		expect(quests[0]?.lines).toEqual(["2", "1"]);
	});

	it("writes quests as alu's make-packdata.py does", () => {
		const byId = new Map(quests.map((q) => [q.id, q]));
		expect(byId.get("0")).toEqual({
			id: "0",
			name: "First Steps",
			desc: "Craft planks.\n\nWood first.\nThen see “Power” (quest 1) and zzzz.",
			lines: ["1"],
			main: true,
			pre: [],
			logic: "AND",
			taskLogic: "AND",
			tasks: [
				{
					type: "retrieval",
					items: [
						{ id: "minecraft:planks", meta: 0, count: 4 },
						{ id: "minecraft:wool", count: 1, ore: "blockWool" },
					],
					anyOne: true,
					consume: true,
				},
			],
			rewards: [
				{
					type: "item",
					items: [{ id: "minecraft:stick", meta: 0, count: 2 }],
				},
			],
		});
		expect(byId.get("1")).toEqual({
			id: "1",
			name: "Power",
			desc: "Charge it.",
			lines: ["2", "1"],
			main: false,
			// A prerequisite that names no quest stays: it counts toward the total and never as done.
			pre: ["0", "999"],
			logic: "AND",
			taskLogic: "AND",
			autoClaim: true,
			tasks: [
				{
					type: "retrieval",
					items: [
						{ id: "IC2:itemBatRE", meta: 26, count: 1, nbt: { charge: 10000 } },
						{
							id: "gregtech:gt.metaitem.01",
							meta: 17032,
							count: 1,
							nbt: { display: { Name: "Shiny" } },
						},
						{ id: "EMT:ElectricBootsTraveller", meta: 1, count: 1 },
					],
					ignoreNBT: true,
				},
				{
					type: "fluid",
					consume: false,
					fluids: [{ fluid: "water", mb: 1000 }],
				},
			],
			rewards: [
				{
					type: "choice",
					items: [
						{ id: "minecraft:iron_ingot", meta: 0, count: 3 },
						{ id: "minecraft:stick", meta: 0, count: 1 },
					],
				},
				{ type: "xp", amount: 10, levels: true },
			],
		});
		expect(byId.get(HUNTER)).toEqual({
			id: HUNTER,
			name: "Hunter",
			desc: "",
			lines: ["2"],
			main: false,
			visibility: "SECRET",
			pre: ["1"],
			logic: "AND",
			taskLogic: "AND",
			repeat: 24000,
			tasks: [
				{ type: "hunt", target: "Zombie", count: 1 },
				{
					type: "location",
					location: { dim: -1, name: "Nether", range: 5, x: 1, y: 2, z: 3 },
				},
			],
			rewards: [{ type: "questcompletion", quest: "0" }],
		});
		// NORMAL visibility is left out; logic is written as the book has it.
		expect(byId.get("5")).toMatchObject({ logic: "NAND", taskLogic: "OR" });
		expect(byId.get("5")?.visibility).toBeUndefined();
	});

	it("writes the chapters in book order", async () => {
		const lines = QuestLinesFile.parse(
			await json(join(out, "questlines.json")),
		);
		expect(lines.lines).toEqual([
			{ id: "2", name: "Power", desc: "", quests: ["1", HUNTER] },
			{ id: "1", name: "Tier 0", desc: "The first tier.", quests: ["0", "1"] },
		]);
	});

	it("takes names in the chosen language, with en and descEn where English differs", async () => {
		const zh = await tempDir("static-zh");
		emitPackdata({
			dataPath: built.data,
			imagesPath: built.images,
			outDir: zh,
			nameLang: "zh_CN",
		});
		expect(checkPackdata(zh).errors).toEqual([]);
		const first = (await jsonLines<QuestRow>(join(zh, "quests.jsonl"))).find(
			(q) => q.id === "0",
		);
		// alu's link text in Chinese, in both descriptions; quest 1 has no zh_CN name, so its English one.
		expect(first).toMatchObject({
			name: "第一步",
			en: "First Steps",
			desc: "见 “Power”（任务 1）。",
			descEn:
				"Craft planks.\n\nWood first.\nThen see “Power”（任务 1） and zzzz.",
		});
		const lines = QuestLinesFile.parse(await json(join(zh, "questlines.json")));
		expect(lines.lines[1]).toEqual({
			id: "1",
			name: "第0阶",
			en: "Tier 0",
			desc: "The first tier.",
			quests: ["0", "1"],
		});
	});
});

describe("the in-game guide", () => {
	it("sorts pages by book, folder language and path, marking a parent that names no page", async () => {
		expect(await jsonLines<GuideRow>(join(out, "guide.jsonl"))).toEqual([
			{
				book: "gregtech",
				lang: "en_us",
				path: "index.md",
				title: "GregTech",
				position: 10,
				items: [{ id: "gregtech:gt.blockmachines", meta: 1002 }],
				text: "# GregTech\n\nMachines.",
			},
			{
				book: "gregtech",
				lang: "en_us",
				path: "machines/ebf.md",
				title: "Electric Blast Furnace",
				parent: "index.md",
				icon: { id: "gregtech:gt.blockmachines", meta: 1000 },
				items: [{ id: "gregtech:gt.metaitem.01", metas: [516, [520, 536]] }],
				quests: ["AAAAAAAAAAAAAAAAAAAAAA=="],
				categories: ["multiblocks"],
				author: "Someone",
				date: "2026-05-27",
				text: "# Electric Blast Furnace\n\nHot.",
			},
			{
				book: "gregtech",
				lang: "zh_cn",
				path: "index.md",
				title: "格雷科技",
				parent: "nowhere.md",
				parentUnknown: true,
				text: "# 格雷科技",
			},
		]);
		const meta = await json<{ guide: Record<string, unknown> }>(
			join(out, "meta.json"),
		);
		expect(meta.guide).toMatchObject({
			pages: 3,
			books: { gregtech: { en_us: 2, zh_cn: 1 } },
			parentsUnknown: 1,
		});
	});
});

describe("the block texture atlas", () => {
	it("lays out blocks.jsonl's textures, then the vanilla ones, and lists the named ones it lacks", async () => {
		const atlas = AtlasFile.parse(
			await json(join(out, "textures", "atlas.json")),
		);
		// `sand` is the build's case-insensitive match of the jar's `Sand`, which as a vanilla texture comes too
		// (alu takes both); the mod texture no block names, chisel:marble/raw, is left out.
		expect(atlas).toEqual({
			format: 1,
			generatedAt: expect.stringMatching(/^[0-9a-f]{16}$/),
			tile: 16,
			columns: 4,
			rows: 1,
			tiles: { planks_oak: 0, sand: 1, Sand: 2, water_still: 3 },
			missing: ["glowstone", "grass_side", "grass_top"],
		});
		const sheet = PNG.sync.read(
			await readFile(join(out, "textures", "atlas.png")),
		);
		expect([sheet.width, sheet.height]).toEqual([64, 16]);
		const pixel = (n: number, x: number, y: number) => {
			const o = (y * sheet.width + n * 16 + x) * 4;
			return [...sheet.data.subarray(o, o + 4)];
		};
		expect(pixel(0, 8, 8)).toEqual([160, 130, 80, 255]);
		expect(pixel(1, 8, 8)).toEqual([220, 210, 160, 255]);
		// An animation's first frame only.
		expect(pixel(3, 8, 15)).toEqual([255, 0, 0, 255]);
	});
});
