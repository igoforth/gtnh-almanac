import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, describe, expect, it } from "vitest";
import { BUILD_FILES, type BuildReport, buildRelease } from "../src/build.ts";
import { plainName, plainText } from "../src/text.ts";
import {
	copyFixture,
	FIXTURE_RAW,
	FIXTURE_TEXTURE_PNGS,
	fixtureTexturesZip,
	sha256,
	tempDir,
} from "./helpers.ts";

const open = (dir: string, file: string = BUILD_FILES.data) =>
	new DatabaseSync(join(dir, file), { readOnly: true });
const rows = (db: DatabaseSync, sql: string, ...params: (string | number)[]) =>
	db
		.prepare(sql)
		.all(...params)
		.map((r) => ({ ...r }));

const FULL = "844c04fe-db0f-8cb2-1122-10f47de98115";

describe("the static fixture's textures.zip", () => {
	it("is what the helper writes", async () => {
		expect(
			(await readFile(join(FIXTURE_RAW, "static", "textures.zip"))).equals(
				fixtureTexturesZip(),
			),
		).toBe(true);
	});
});

describe("quest text", () => {
	it("is alu's plain text, with links to quests of the book kept as markers", () => {
		expect(plainName("§9§lFirst  Steps ")).toBe("First Steps");
		expect(plainName("&#FF0000&#00FF00Red&r and §")).toBe("Red and");
		const link = (encoded: string) =>
			encoded === "AAAAAAAAAAAAAAAAAAAAAQ" ? "1" : null;
		expect(
			plainText(
				"A\r\n\r\n\r\n\r\n[note]B[/note]  \t\n[img src]x\n[/img]C [questlink] AAAAAAAAAAAAAAAAAAAAAQ [/questlink], [questlink]zz[/questlink] [other]",
				link,
			),
		).toBe("A\n\nB\nC [questlink]1[/questlink], zz [other]");
	});
});

describe("the quest book, guide and block textures", () => {
	let out: string;
	let report: BuildReport;
	let db: DatabaseSync;
	beforeAll(async () => {
		out = await tempDir("static");
		report = await buildRelease({ rawDir: FIXTURE_RAW, outDir: out });
		db = open(out);
	});

	it("counts them in the report", () => {
		expect(report.counts).toMatchObject({
			quests: 3,
			questLines: 2,
			guidePages: 3,
			blockTextures: 4,
		});
		expect(report.sides.static).toEqual({ status: "ok" });
		expect(report.invalid).toEqual({});
	});

	it("keys quests by alu's ids and keeps their settings with alu's defaults", () => {
		expect(
			rows(
				db,
				"SELECT q.quest, q.main, q.visibility, q.logic, q.task_logic, q.repeat, q.auto_claim, s.key AS icon FROM quests q LEFT JOIN subjects s ON s.id = q.icon ORDER BY q.quest",
			),
		).toEqual([
			{
				quest: "0",
				main: 1,
				visibility: "NORMAL",
				logic: "AND",
				task_logic: "AND",
				repeat: null,
				auto_claim: 0,
				icon: "minecraft:planks@0",
			},
			{
				quest: "1",
				main: 0,
				visibility: null,
				logic: "AND",
				task_logic: "AND",
				repeat: null,
				auto_claim: 1,
				icon: null,
			},
			{
				quest: FULL,
				main: 0,
				visibility: "SECRET",
				logic: "AND",
				task_logic: "AND",
				repeat: 24000,
				auto_claim: 0,
				icon: null,
			},
		]);
		expect(
			rows(
				db,
				"SELECT quest, ordinal, prerequisite FROM quest_prerequisites ORDER BY quest, ordinal",
			),
		).toEqual([
			{ quest: "1", ordinal: 0, prerequisite: "0" },
			{ quest: "1", ordinal: 1, prerequisite: "999" },
			{ quest: FULL, ordinal: 0, prerequisite: "1" },
		]);
	});

	it("cleans titles and descriptions, and links quests by id", () => {
		expect(rows(db, "SELECT * FROM quest_text ORDER BY quest")).toEqual([
			{
				quest: "0",
				lang: "en_US",
				title: "First Steps",
				description:
					"Craft planks.\n\nWood first.\nThen see [questlink]1[/questlink] and zzzz.",
				source: "pack",
			},
			{
				quest: "1",
				lang: "en_US",
				title: "Power",
				description: "Charge it.",
				source: "pack",
			},
			{
				quest: FULL,
				lang: "en_US",
				title: "Hunter",
				description: "",
				source: "pack",
			},
		]);
		expect(rows(db, "SELECT * FROM quest_line_text ORDER BY line")).toEqual([
			{
				line: "1",
				lang: "en_US",
				title: "Tier 0",
				description: "The first tier.",
				source: "pack",
			},
			{
				line: "2",
				lang: "en_US",
				title: "Power",
				description: "",
				source: "pack",
			},
		]);
	});

	it("orders chapters by the book and their quests by prerequisite depth, then place", () => {
		expect(
			rows(
				db,
				"SELECT line, ordinal, visibility FROM quest_lines ORDER BY ordinal",
			),
		).toEqual([
			{ line: "2", ordinal: 0, visibility: null },
			{ line: "1", ordinal: 1, visibility: "NORMAL" },
		]);
		// Chapter 1 lists quest 0 twice and a quest the book lacks: the first place in order is kept.
		expect(
			rows(
				db,
				"SELECT line, quest, ordinal, x, y FROM quest_line_members ORDER BY line, ordinal",
			),
		).toEqual([
			{ line: "1", quest: "0", ordinal: 0, x: 40, y: 0 },
			{ line: "1", quest: "1", ordinal: 1, x: 0, y: 0 },
			{ line: "2", quest: "1", ordinal: 0, x: 0, y: 0 },
			{ line: "2", quest: FULL, ordinal: 1, x: 0, y: 30 },
		]);
	});

	it("keeps tasks with alu's fields and their items as subjects", () => {
		expect(
			rows(
				db,
				"SELECT quest, task, type, consume, any_one, ignore_nbt, allow, target, count, range, location FROM quest_tasks ORDER BY quest, task",
			),
		).toEqual([
			{
				quest: "0",
				task: 0,
				type: "bq_standard:retrieval",
				consume: 1,
				any_one: 1,
				ignore_nbt: 0,
				allow: null,
				target: null,
				count: null,
				range: null,
				location: null,
			},
			{
				quest: "1",
				task: 0,
				type: "bq_standard:retrieval",
				consume: null,
				any_one: 0,
				ignore_nbt: 1,
				allow: null,
				target: null,
				count: null,
				range: null,
				location: null,
			},
			{
				quest: "1",
				task: 1,
				type: "bq_standard:fluid",
				consume: 0,
				any_one: 0,
				ignore_nbt: 0,
				allow: null,
				target: null,
				count: null,
				range: null,
				location: null,
			},
			{
				quest: FULL,
				task: 0,
				type: "bq_standard:hunt",
				consume: null,
				any_one: 0,
				ignore_nbt: 0,
				allow: null,
				target: "Zombie",
				count: 1,
				range: null,
				location: null,
			},
			{
				quest: FULL,
				task: 1,
				type: "bq_standard:location",
				consume: null,
				any_one: 0,
				ignore_nbt: 0,
				allow: null,
				target: null,
				count: null,
				range: null,
				location: '{"dim":-1,"name":"Nether","range":5,"x":1,"y":2,"z":3}',
			},
		]);
		expect(
			rows(
				db,
				"SELECT i.quest, i.task, i.slot, s.kind, s.key, i.amount, i.ore, i.nbt FROM quest_task_items i JOIN subjects s ON s.id = i.subject ORDER BY i.quest, i.task, i.slot",
			).map((r) =>
				r.kind === "stack" ? { ...r, key: String(r.key).split("#")[0] } : r,
			),
		).toEqual([
			{
				quest: "0",
				task: 0,
				slot: 0,
				kind: "item",
				key: "minecraft:planks@0",
				amount: 4,
				ore: null,
				nbt: null,
			},
			{
				quest: "0",
				task: 0,
				slot: 1,
				kind: "item",
				key: "minecraft:wool@32767",
				amount: 1,
				ore: "blockWool",
				nbt: null,
			},
			// NEI lists this charged battery as its own entry, so its NBT is identity (DESIGN §6.1).
			{
				quest: "1",
				task: 0,
				slot: 0,
				kind: "stack",
				key: "IC2:itemBatRE@26",
				amount: 1,
				ore: null,
				nbt: null,
			},
			{
				quest: "1",
				task: 0,
				slot: 1,
				kind: "item",
				key: "gregtech:gt.metaitem.01@17032",
				amount: 1,
				ore: null,
				nbt: '{"display":{"c":{"Name":{"str":"Shiny"}}}}',
			},
			{
				quest: "1",
				task: 0,
				slot: 2,
				kind: "item",
				key: "EMT:ElectricBootsTraveller@1",
				amount: 1,
				ore: null,
				nbt: null,
			},
			{
				quest: "1",
				task: 1,
				slot: 0,
				kind: "fluid",
				key: "water",
				amount: 1000,
				ore: null,
				nbt: null,
			},
		]);
	});

	it("adds no item rows for items only the quest book names", () => {
		expect(
			rows(
				db,
				"SELECT count(*) AS n FROM items WHERE registry = 'EMT:ElectricBootsTraveller'",
			),
		).toEqual([{ n: 0 }]);
		expect(report.notes).toContain(
			"quests: 1 item references name no item of the game data (a damaged tool names its damage value; DESIGN §6.1 keys it at meta 0)",
		);
	});

	it("keeps rewards with their items, completions and experience", () => {
		expect(
			rows(db, "SELECT * FROM quest_rewards ORDER BY quest, reward"),
		).toEqual([
			{
				quest: "0",
				reward: 0,
				type: "bq_standard:item",
				completes: null,
				amount: null,
				levels: null,
			},
			{
				quest: "1",
				reward: 0,
				type: "bq_standard:choice",
				completes: null,
				amount: null,
				levels: null,
			},
			{
				quest: "1",
				reward: 1,
				type: "bq_standard:xp",
				completes: null,
				amount: 10,
				levels: 1,
			},
			{
				quest: FULL,
				reward: 0,
				type: "bq_standard:questcompletion",
				completes: "0",
				amount: null,
				levels: null,
			},
		]);
		expect(
			rows(
				db,
				"SELECT i.quest, i.reward, i.slot, s.key, i.amount FROM quest_reward_items i JOIN subjects s ON s.id = i.subject ORDER BY i.quest, i.reward, i.slot",
			),
		).toEqual([
			{ quest: "0", reward: 0, slot: 0, key: "minecraft:stick@0", amount: 2 },
			{
				quest: "1",
				reward: 0,
				slot: 0,
				key: "minecraft:iron_ingot@0",
				amount: 3,
			},
			{ quest: "1", reward: 0, slot: 1, key: "minecraft:stick@0", amount: 1 },
		]);
	});

	it("keeps guide pages per book, path and language, with parents resolved", () => {
		expect(
			rows(
				db,
				"SELECT book, path, lang, title, parent, position, icon, items, quests, categories, author, date, markdown, source FROM guide_pages ORDER BY book, path, lang",
			),
		).toEqual([
			{
				book: "gregtech",
				path: "index.md",
				lang: "en_US",
				title: "GregTech",
				parent: null,
				position: 10,
				icon: null,
				items: '[{"id":"gregtech:gt.blockmachines","meta":1002}]',
				quests: "[]",
				categories: "[]",
				author: null,
				date: null,
				markdown: "# GregTech\n\nMachines.",
				source: "pack",
			},
			{
				book: "gregtech",
				path: "index.md",
				lang: "zh_CN",
				title: "格雷科技",
				parent: "nowhere.md",
				position: null,
				icon: null,
				items: "[]",
				quests: "[]",
				categories: "[]",
				author: null,
				date: null,
				markdown: "# 格雷科技",
				source: "pack",
			},
			{
				book: "gregtech",
				path: "machines/ebf.md",
				lang: "en_US",
				title: "Electric Blast Furnace",
				parent: "index.md",
				position: null,
				icon: '{"id":"gregtech:gt.blockmachines","meta":1000}',
				items: '[{"id":"gregtech:gt.metaitem.01","metas":[516,[520,536]]}]',
				quests: '["AAAAAAAAAAAAAAAAAAAAAA=="]',
				categories: '["multiblocks"]',
				author: "Someone",
				date: "2026-05-27",
				markdown: "# Electric Blast Furnace\n\nHot.",
				source: "pack",
			},
		]);
		expect(report.notes).toContain(
			"guide: 1 pages name a parent that is no page; kept as written",
		);
	});

	it("puts block textures into images.sqlite, with frames and the spellings blocks uses", () => {
		const images = open(out, BUILD_FILES.images);
		const { planks, sand, marble } = FIXTURE_TEXTURE_PNGS;
		expect(
			rows(
				images,
				"SELECT texture, image, frames FROM block_textures ORDER BY texture",
			),
		).toEqual([
			{ texture: "chisel:marble/raw", image: sha256(marble), frames: 2 },
			{ texture: "minecraft:Sand", image: sha256(sand), frames: 1 },
			{ texture: "minecraft:planks_oak", image: sha256(planks), frames: 1 },
			{ texture: "minecraft:sand", image: sha256(sand), frames: 1 },
		]);
		expect(
			rows(
				images,
				"SELECT width, height FROM images WHERE sha256 = ?",
				sha256(marble),
			),
		).toEqual([{ width: 16, height: 32 }]);
		images.close();
		expect(report.notes).toEqual(
			expect.arrayContaining([
				"textures: 1 textures the static stage could not decode",
				"textures: 1 block texture names found under another spelling",
				"textures: 3 block texture names that no jar has",
			]),
		);
	});

	it("records the static collectors from run.json", () => {
		expect(
			rows(
				db,
				"SELECT collector, status, rows FROM collectors WHERE side = 'static' ORDER BY collector",
			),
		).toEqual([
			{ collector: "guide", status: "complete", rows: 3 },
			{ collector: "quests", status: "complete", rows: 3 },
			{ collector: "textures", status: "complete", rows: 4 },
		]);
	});
});

describe("the static stage on its own", () => {
	it("builds a database from static raw input alone", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		await rm(join(raw, "server"), { recursive: true });
		await rm(join(raw, "client"), { recursive: true });
		const out = await tempDir("static-only");
		const report = await buildRelease({ rawDir: raw, outDir: out });
		expect(report.sides).toEqual({
			server: { status: "absent" },
			client: { status: "absent" },
			static: { status: "ok" },
		});
		expect(report.counts).toMatchObject({
			quests: 3,
			questLines: 2,
			guidePages: 3,
			items: 0,
		});
		// Without a block table there is nothing to alias.
		expect(report.counts.blockTextures).toBe(3);
	});

	it("records the static collectors absent when the stage did not run", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		await rm(join(raw, "static"), { recursive: true });
		const out = await tempDir("no-static");
		const report = await buildRelease({ rawDir: raw, outDir: out });
		const db = open(out);
		expect(
			rows(
				db,
				"SELECT collector, status, notes FROM collectors WHERE side = 'static' ORDER BY collector",
			),
		).toEqual(
			["guide", "quests", "textures"].map((collector) => ({
				collector,
				status: "absent",
				notes: '["the static stage did not run"]',
			})),
		);
		db.close();
		expect(report.counts).toMatchObject({
			quests: 0,
			guidePages: 0,
			blockTextures: 0,
		});
	});

	it("rejects texture records whose PNG textures.zip lacks, and chapters that fail their schema", async () => {
		const raw = await copyFixture((file, lines) =>
			file === "static/textures.jsonl"
				? [
						...lines,
						JSON.stringify({
							texture: "x:gone",
							source: "a.jar",
							png: "f".repeat(64),
							frames: 1,
							width: 16,
							height: 16,
						}),
					]
				: file === "static/questlines.json"
					? [...lines, JSON.stringify({ uuid: "nope", order: 5 })]
					: lines,
		);
		const report = await buildRelease({
			rawDir: raw,
			outDir: await tempDir("bad-static"),
		});
		expect(report.invalid).toEqual({
			"static/textures": 1,
			"static/questlines": 1,
		});
		expect(report.counts.questLines).toBe(2);
	});

	it("refuses a static run.json for another release", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		const path = join(raw, "static", "run.json");
		const run = JSON.parse(await readFile(path, "utf8"));
		await writeFile(path, JSON.stringify({ ...run, release: "2.9.2" }));
		await expect(
			buildRelease({ rawDir: raw, outDir: await tempDir("other-release") }),
		).rejects.toThrow(/disagree on the release/);
	});
});
