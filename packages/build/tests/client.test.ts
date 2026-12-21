import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { APPLICATION_ID, SCHEMA_VERSION } from "@gtnh-almanac/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { BUILD_FILES, type BuildReport, buildRelease } from "../src/build.ts";
import { dumpLines } from "../src/dump.ts";
import { pngSize } from "../src/images.ts";
import {
	copyFixture,
	FIXTURE_PNGS,
	FIXTURE_RAW,
	FIXTURE_TEXTURE_PNGS,
	fixtureIconsZip,
	sha256,
	solidPng,
	storedZip,
	tempDir,
} from "./helpers.ts";

const [RED, GREEN, BLUE] = FIXTURE_PNGS.map(sha256) as [string, string, string];
/** The static fixture's block texture tiles, which images.sqlite holds next to the icons. */
const TEXTURE_IMAGES = Object.keys(FIXTURE_TEXTURE_PNGS).length;

let out: string;
let report: BuildReport;
let data: DatabaseSync;
let images: DatabaseSync;
const rows = (db: DatabaseSync, sql: string) =>
	db
		.prepare(sql)
		.all()
		.map((r) => ({ ...r }));

beforeAll(async () => {
	out = await tempDir("client");
	report = await buildRelease({
		rawDir: FIXTURE_RAW,
		outDir: out,
		dataset: { build_key: "build-1", channel: "stable" },
	});
	data = new DatabaseSync(join(out, BUILD_FILES.data), { readOnly: true });
	images = new DatabaseSync(join(out, BUILD_FILES.images), { readOnly: true });
});

describe("the fixture's client data", () => {
	it("leaves NEI's fluid display entries out of the item catalog and names", () => {
		expect(
			rows(
				data,
				"SELECT key FROM subjects WHERE key LIKE 'NotEnoughItems:neiFluidDisplay%'",
			),
		).toEqual([]);
		expect(report.notes).toEqual(
			expect.arrayContaining([
				"nei-items: 1 fluid display entries left out",
				"names: 1 fluid display entries left out",
				"tooltips: 1 fluid display entries left out",
				"icons: 1 fluid display entries left out",
			]),
		);
	});

	it("writes tooltips per subject, language and mode; the smallest of two records wins", () => {
		expect(
			rows(
				data,
				"SELECT s.kind, s.key, t.lang, t.mode, t.lines FROM tooltips t JOIN subjects s ON s.id = t.subject ORDER BY s.key, t.mode",
			),
		).toEqual([
			{
				kind: "stack",
				key: "IC2:itemBatRE@26#c290391234fd9207",
				lang: "en_US",
				mode: "plain",
				lines: '["Charge 10000 EU"]',
			},
			{
				kind: "stack",
				key: "IC2:itemBatRE@26#c290391234fd9207",
				lang: "en_US",
				mode: "shift",
				lines: '["Charge 10000 EU","Tier 1"]',
			},
			{
				kind: "item",
				key: "gregtech:gt.blockmachines@1170",
				lang: "en_US",
				mode: "ctrl",
				lines: '["Structure: 3 x 1 x 2"]',
			},
			{
				kind: "item",
				key: "gregtech:gt.blockmachines@1170",
				lang: "en_US",
				mode: "plain",
				lines: '["Controller block for the Assembling Machine"]',
			},
			{
				kind: "item",
				key: "minecraft:iron_ingot@0",
				lang: "en_US",
				mode: "plain",
				lines: '["Fe"]',
			},
		]);
		expect(report.notes).toContain(
			"tooltips: 1 tooltips of stacks whose NBT is not identity left out",
		);
	});

	it("writes structures with sorted tiers and the palette as world and item keys", () => {
		expect(
			rows(
				data,
				"SELECT s.key, st.tiers, st.max_tier, st.size, st.origin, st.facing, st.palette, st.runs FROM structures st JOIN subjects s ON s.id = st.controller ORDER BY st.tiers",
			),
		).toEqual([
			{
				key: "gregtech:gt.blockmachines@1170",
				tiers: "[1]",
				max_tier: 1,
				size: "[3,1,2]",
				origin: "[1,0,0]",
				facing: "north",
				palette:
					'[{"block":"minecraft:air@0","item":null},{"block":"gregtech:gt.blockcasings2@0","item":"gregtech:gt.blockcasings2@0"},{"block":"gregtech:gt.blockmachines@0","item":"gregtech:gt.blockmachines@1170"}]',
				runs: "[1,1,2,1,1,1,1,3]",
			},
			{
				key: "gregtech:gt.blockmachines@1170",
				tiers: "[2,3]",
				max_tier: 3,
				size: "[1,2,1]",
				origin: "[0,0,0]",
				facing: "north",
				palette:
					'[{"block":"minecraft:air@0","item":null},{"block":"gregtech:gt.blockcasings2@1","item":null}]',
				runs: "[1,1,0,1]",
			},
		]);
	});

	it("merges Chisel groups and keeps their members as item subjects", () => {
		expect(rows(data, "SELECT grp, ore FROM carving_groups")).toEqual([
			{ grp: "iron_block", ore: null },
			{ grp: "marble", ore: "blockMarble" },
		]);
		expect(
			rows(
				data,
				"SELECT cm.grp, s.kind, s.key, i.in_nei FROM carving_members cm JOIN subjects s ON s.id = cm.subject JOIN items i ON i.subject = cm.subject ORDER BY cm.grp, s.key",
			),
		).toEqual([
			{ grp: "iron_block", kind: "item", key: "chisel:iron@3", in_nei: 0 },
			{
				grp: "iron_block",
				kind: "item",
				key: "minecraft:iron_block@0",
				in_nei: 0,
			},
			{ grp: "marble", kind: "item", key: "chisel:marble@0", in_nei: 0 },
			{ grp: "marble", kind: "item", key: "chisel:marble@1", in_nei: 0 },
			{ grp: "marble", kind: "item", key: "chisel:marble@2", in_nei: 0 },
		]);
	});

	it("writes blocks under their item", () => {
		expect(
			rows(
				data,
				"SELECT s.key, b.color, b.color_top, b.light, b.falls, b.texture, b.texture_top FROM blocks b JOIN subjects s ON s.id = b.subject ORDER BY s.key",
			),
		).toEqual([
			{
				key: "minecraft:glowstone@0",
				color: 11300181,
				color_top: null,
				light: 15,
				falls: 0,
				texture: "minecraft:glowstone",
				texture_top: null,
			},
			{
				key: "minecraft:grass@0",
				color: 7697781,
				color_top: 7979098,
				light: 0,
				falls: 0,
				texture: "minecraft:grass_side",
				texture_top: "minecraft:grass_top",
			},
			{
				key: "minecraft:planks@0",
				color: 10255182,
				color_top: null,
				light: 0,
				falls: 0,
				texture: "minecraft:planks_oak",
				texture_top: null,
			},
			{
				key: "minecraft:sand@0",
				color: 14406560,
				color_top: null,
				light: 0,
				falls: 1,
				texture: "minecraft:sand",
				texture_top: null,
			},
		]);
	});

	it("reports the counts gate G3 measures coverage with", () => {
		expect(report.counts).toMatchObject({
			items: 35,
			namedItems: 5,
			tooltips: 2,
			icons: 6,
			iconGaps: 3,
			structures: 2,
			carvingGroups: 2,
			blocks: 4,
		});
	});
});

describe("images.sqlite", () => {
	it("stands alone: the dataset identity and the release and build key of data.sqlite", () => {
		expect({ ...images.prepare("PRAGMA application_id").get() }).toEqual({
			application_id: APPLICATION_ID,
		});
		expect({ ...images.prepare("PRAGMA user_version").get() }).toEqual({
			user_version: SCHEMA_VERSION,
		});
		const dataset = Object.fromEntries(
			rows(images, "SELECT key, value FROM dataset").map((r) => [
				r.key,
				r.value,
			]),
		);
		expect(Object.keys(dataset).sort()).toEqual([
			"build_key",
			"content_hash",
			"notices",
			"release",
		]);
		expect(dataset).toMatchObject({
			release: "2.9.3",
			build_key: "build-1",
			content_hash: report.images.contentHash,
		});
	});

	it("holds each image once, with its size from the PNG header", () => {
		expect(
			rows(
				images,
				"SELECT sha256, width, height FROM images WHERE sha256 IN (SELECT image FROM icons) ORDER BY sha256",
			),
		).toEqual(
			[
				{ sha256: RED, width: 2, height: 2 },
				{ sha256: GREEN, width: 2, height: 2 },
				{ sha256: BLUE, width: 4, height: 2 },
			].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)),
		);
		const png = images
			.prepare("SELECT png FROM images WHERE sha256 = ?")
			.get(BLUE) as { png: Uint8Array };
		expect(sha256(Buffer.from(png.png))).toBe(BLUE);
	});

	it("keeps an image over a gap, and the smallest gap reason when there is no image", () => {
		expect(rows(images, "SELECT kind, key, image FROM icons")).toEqual([
			{ kind: "fluid", key: "steam", image: RED },
			{ kind: "fluid", key: "water", image: BLUE },
			{ kind: "item", key: "gregtech:gt.metaitem.01@17032", image: RED },
			{ kind: "item", key: "minecraft:iron_ingot@0", image: RED },
			{ kind: "item", key: "minecraft:planks@0", image: GREEN },
			{ kind: "stack", key: "IC2:itemBatRE@26#c290391234fd9207", image: BLUE },
		]);
		expect(rows(images, "SELECT kind, key, reason FROM icon_gaps")).toEqual([
			{ kind: "fluid", key: "molten.steel", reason: "checkerboard" },
			{ kind: "item", key: "IC2:itemBatRE@26", reason: "blank" },
			{ kind: "item", key: "minecraft:stick@0", reason: "blank" },
		]);
		// Block textures come from the static fixture (static.test.ts).
		expect(rows(images, "SELECT count(*) AS n FROM block_textures")).toEqual([
			{ n: 4 },
		]);
	});

	it("is described in the report", () => {
		expect(report.images).toMatchObject({
			file: "images.sqlite",
			images: 3 + TEXTURE_IMAGES,
			icons: 6,
			gaps: 3,
			integrity: [],
		});
		expect(report.images.bytes).toBeGreaterThan(0);
		expect(Object.keys(report.images.tableHashes)).toEqual([
			"images",
			"icons",
			"icon_gaps",
			"block_textures",
		]);
	});

	it("dumps canonically, like data.sqlite", () => {
		expect([...dumpLines(images, "icon_gaps")]).toEqual([
			'["icon_gaps","fluid","molten.steel","checkerboard"]',
			'["icon_gaps","item","IC2:itemBatRE@26","blank"]',
			'["icon_gaps","item","minecraft:stick@0","blank"]',
		]);
	});

	it("reads the PNG size from IHDR and refuses bytes that are not a PNG", () => {
		expect(pngSize(solidPng(3, 5, [0, 0, 0, 0]))).toEqual({
			width: 3,
			height: 5,
		});
		expect(pngSize(Buffer.from("not a png at all, really not"))).toBeNull();
	});
});

describe("the fixture's icons.zip", () => {
	it("is exactly what the test helper writes", async () => {
		expect(
			(await readFile(join(FIXTURE_RAW, "client", "icons.zip"))).equals(
				fixtureIconsZip(),
			),
		).toBe(true);
	});

	it("gives the same images.sqlite whatever its entry order (G6)", async () => {
		const reversed = await copyFixture((_file, lines) => lines);
		await writeFile(
			join(reversed, "client", "icons.zip"),
			fixtureIconsZip([...FIXTURE_PNGS].reverse()),
		);
		const dir = await tempDir("reversed");
		const again = await buildRelease({
			rawDir: reversed,
			outDir: dir,
			dataset: { build_key: "build-1", channel: "stable" },
		});
		expect(again.images.contentHash).toBe(report.images.contentHash);
		expect(
			(await readFile(join(dir, BUILD_FILES.images))).equals(
				await readFile(join(out, BUILD_FILES.images)),
			),
		).toBe(true);
	});

	it("rejects icons whose PNG is damaged or missing, for gate G2", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		const [, green, blue] = FIXTURE_PNGS;
		const damaged = Buffer.concat([blue, Buffer.from([0])]);
		// Red is missing, blue's bytes no longer match their name, green is intact.
		await writeFile(
			join(raw, "client", "icons.zip"),
			storedZip([
				[`${sha256(green)}.png`, green],
				[`${sha256(blue)}.png`, damaged],
				["readme.txt", Buffer.from("x")],
			]),
		);
		const result = await buildRelease({
			rawDir: raw,
			outDir: await tempDir("damaged"),
		});
		// Red: iron ingot, iron plate, steam. Blue: the battery stack, water.
		expect(result.invalid).toEqual({
			"client/fluid-icons": 2,
			"client/icons": 3,
		});
		expect(result.notes).toEqual(
			expect.arrayContaining([
				"icons.zip: 1 entries not named <sha256>.png left out",
				"icons.zip: 1 entries whose bytes are not a PNG or do not match their sha256",
			]),
		);
		expect(result.images).toMatchObject({
			images: 1 + TEXTURE_IMAGES,
			icons: 1,
			gaps: 3,
		});
	});
});

describe("an icons.zip that is not a zip", () => {
	it("rejects every icon that names a PNG instead of stopping the build", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		await writeFile(join(raw, "client", "icons.zip"), "not a zip");
		const result = await buildRelease({
			rawDir: raw,
			outDir: await tempDir("not-zip"),
		});
		expect(result.invalid).toEqual({
			"client/fluid-icons": 2,
			"client/icons": 4,
		});
		expect(
			result.notes.some((n) => n.startsWith("icons.zip: unreadable as a zip")),
		).toBe(true);
		// The planks' gap stands once its image is gone.
		expect(result.images).toMatchObject({
			images: TEXTURE_IMAGES,
			icons: 0,
			gaps: 4,
		});
	});
});

describe("structure records", () => {
	it("are rejected when their runs do not cover the box", async () => {
		const raw = await copyFixture((file, lines) =>
			file === "client/structures.jsonl"
				? [...lines, lines[0]?.replace("[1,1,2,1,1,1,1,3]", "[1,1,2,1]") ?? ""]
				: lines,
		);
		const result = await buildRelease({
			rawDir: raw,
			outDir: await tempDir("structures"),
		});
		expect(result.invalid).toEqual({ "client/structures": 1 });
		expect(result.errors).toEqual([
			"structures: gregtech:gt.blockmachines@1170 runs cover 2 of 6 cells",
		]);
		expect(result.counts.structures).toBe(2);
	});
});

describe("gate G5's cross-check", () => {
	it("compares every GT map's server recipes with its NEI pages by comparison key", () => {
		expect(report.crossCheck?.maps).toEqual({
			// Server: 200 and 100 ticks, the battery and the torch; the hidden circuit recipe apart. NEI draws the
			// 200-tick recipe without its circuit, so only the torch matches.
			"gt:gt.recipe.assembler": {
				server: 4,
				hidden: 1,
				nei: 2,
				matched: 1,
				pages: 1,
			},
			"gt:gt.recipe.centrifuge": {
				server: 1,
				hidden: 0,
				nei: 1,
				matched: 1,
				pages: 1,
			},
			"gt:gt.recipe.dieselgeneratorfuels": {
				server: 1,
				hidden: 0,
				nei: 1,
				matched: 1,
				pages: 1,
			},
			"gt:gt.recipe.fusionreactor": {
				server: 1,
				hidden: 0,
				nei: 1,
				matched: 1,
				pages: 1,
			},
			"gt:gt.recipe.orphanmap": {
				server: 1,
				hidden: 0,
				nei: 1,
				matched: 1,
				pages: 1,
			},
		});
	});

	it("leaves NEI's GT rows out of the dataset", () => {
		expect(
			rows(
				data,
				"SELECT count(*) AS n FROM categories WHERE source = 'nei' AND handler_class = 'gregtech.nei.GTNEIDefaultHandler'",
			),
		).toEqual([{ n: 0 }]);
	});

	it("is absent, with an empty images.sqlite, when only the server ran", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		await rm(join(raw, "client"), { recursive: true });
		await rm(join(raw, "static"), { recursive: true });
		const dir = await tempDir("server-only");
		const result = await buildRelease({ rawDir: raw, outDir: dir });
		expect(result.crossCheck).toBeNull();
		expect(result.sides).toEqual({
			server: { status: "ok" },
			client: { status: "absent" },
			static: { status: "absent" },
		});
		expect(result.images).toMatchObject({ images: 0, icons: 0, gaps: 0 });
		expect(result.counts).toMatchObject({
			namedItems: 0,
			tooltips: 0,
			icons: 0,
			iconGaps: 0,
		});
		const db = new DatabaseSync(join(dir, BUILD_FILES.images), {
			readOnly: true,
		});
		expect(rows(db, "SELECT count(*) AS n FROM icons")).toEqual([{ n: 0 }]);
		db.close();
	});

	it("records a side with a run.json but no done marker as unfinished", async () => {
		const raw = await copyFixture((_file, lines) => lines);
		await rm(join(raw, "client", "done"));
		const result = await buildRelease({
			rawDir: raw,
			outDir: await tempDir("unfinished"),
		});
		expect(result.sides.client).toEqual({ status: "unfinished" });
		expect(result.crossCheck).toBeNull();
	});
});
