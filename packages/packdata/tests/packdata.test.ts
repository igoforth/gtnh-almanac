import { createHash } from "node:crypto";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PNG } from "pngjs";
import { beforeAll, describe, expect, it } from "vitest";
import {
	AtlasFile,
	checkPackdata,
	type EmitSummary,
	emitPackdata,
	GuideRow,
	HandlersFile,
	IconsFile,
	iconCellOf,
	itemsSha1,
	QuestLinesFile,
	QuestRow,
	type RecipeRow,
	type StructureRow,
} from "../src/index.ts";
import {
	type Built,
	buildFixture,
	filesOf,
	json,
	jsonLines,
	tempDir,
} from "./helpers.ts";

/** The brain's `itemLines` (alu `brain/src/packdata/icons.ts`), written out again: every non-empty line counts. */
function aluItemsSha1(itemsJsonl: string): { sha1: string; count: number } {
	const hash = createHash("sha1");
	let count = 0;
	for (const line of itemsJsonl.split("\n")) {
		if (line.trim().length === 0) continue;
		count++;
		const row = JSON.parse(line) as { id?: unknown; meta?: unknown };
		const id = typeof row.id === "string" ? row.id : "";
		const meta = typeof row.meta === "number" ? row.meta : 0;
		hash.update(`${id}/${meta}\n`);
	}
	return { sha1: hash.digest("hex"), count };
}

const emit = async (built: Built, options: { nameLang?: string } = {}) => {
	const outDir = await tempDir("emit");
	const summary = emitPackdata({
		dataPath: built.data,
		imagesPath: built.images,
		outDir,
		...options,
	});
	return { outDir, summary };
};

let fixture: Built;
let out: string;
let summary: EmitSummary;
let recipes: RecipeRow[];

beforeAll(async () => {
	fixture = await buildFixture();
	({ outDir: out, summary } = await emit(fixture));
	recipes = await jsonLines<RecipeRow>(join(out, "recipes.jsonl"));
});

describe("packdata emitted from the fixture build", () => {
	it("conforms to the contract, file by file and across files", () => {
		expect(checkPackdata(out).errors).toEqual([]);
	});

	it("writes every packdata file when both sides and the static stage ran, and names the build in meta.json", async () => {
		expect([...(await filesOf(out)).keys()].sort()).toEqual([
			"blocks.jsonl",
			"carving.jsonl",
			"guide.jsonl",
			"handlers.json",
			"icons/icons-000.png",
			"icons/icons.json",
			"items.jsonl",
			"meta.json",
			"questlines.json",
			"quests.jsonl",
			"recipes.jsonl",
			"structures.jsonl",
			"textures/atlas.json",
			"textures/atlas.png",
			"tooltips.jsonl",
		]);
		// Each static file against its schema (the cross-file rules are in the conformance test above).
		expect(
			(await jsonLines(join(out, "quests.jsonl"))).map(
				(q) => QuestRow.parse(q).id,
			),
		).toEqual(["1", "844c04fe-db0f-8cb2-1122-10f47de98115", "0"]);
		expect(
			QuestLinesFile.parse(await json(join(out, "questlines.json"))).lines.map(
				(l) => l.id,
			),
		).toEqual(["2", "1"]);
		expect(
			(await jsonLines(join(out, "guide.jsonl"))).map(
				(p) => GuideRow.parse(p).path,
			),
		).toEqual(["index.md", "machines/ebf.md", "index.md"]);
		expect(
			AtlasFile.parse(await json(join(out, "textures", "atlas.json"))).tiles,
		).toEqual({
			planks_oak: 0,
			sand: 1,
			Sand: 2,
		});
		const meta = await json<{ almanac: Record<string, unknown> }>(
			join(out, "meta.json"),
		);
		expect(meta.almanac).toMatchObject({
			release: "2.9.3",
			buildKey: "build-1",
			contentHash: summary.contentHash,
			imagesContentHash: summary.imagesContentHash,
			nameLang: "en_US",
		});
		expect(summary.buildKey).toBe("build-1");
		expect(summary.contentHash).toMatch(/^[0-9a-f]{64}$/);
	});

	it("skips nothing and writes no empty file", async () => {
		expect(summary.skipped).toEqual([]);
		for (const [file, bytes] of await filesOf(out))
			expect([file, bytes.length > 0]).toEqual([file, true]);
	});

	it("skips the static stage's files with the collector status when it did not run, and writes no placeholder", async () => {
		const built = await buildFixture(undefined, ["server", "client"]);
		const { outDir, summary } = await emit(built);
		expect(checkPackdata(outDir).errors).toEqual([]);
		expect(summary.skipped).toEqual([
			{
				file: "textures/atlas.json",
				reason: "no block textures in images.sqlite (static textures: absent)",
			},
			{ file: "quests.jsonl", reason: "no quest book (static quests: absent)" },
			{
				file: "questlines.json",
				reason: "no quest book (static quests: absent)",
			},
			{
				file: "guide.jsonl",
				reason: "no in-game guide (static guide: absent)",
			},
		]);
		const files = await filesOf(outDir);
		for (const s of summary.skipped)
			expect([s.file, files.has(s.file)]).toEqual([s.file, false]);
		for (const [file, bytes] of files)
			expect([file, bytes.length > 0]).toEqual([file, true]);
	});

	it("orders items.jsonl by NEI's item list and leaves unnamed items out", async () => {
		const items = await jsonLines<{
			id: string;
			meta: number;
			name: string;
			variants?: number;
		}>(join(out, "items.jsonl"));
		expect(items.map((i) => `${i.id}/${i.meta} ${i.name}`)).toEqual([
			"minecraft:iron_ingot/0 Iron Ingot",
			"minecraft:planks/0 Oak Wood Planks",
			"gregtech:gt.metaitem.01/17032 Iron Plate",
			"IC2:itemBatRE/26 RE-Battery",
			"minecraft:stick/0 Stick",
		]);
		// The charged battery is an NBT stack NEI lists on its own, under another name.
		expect(items[3]?.variants).toBe(1);
		expect(summary.notes.some((n) => n.includes("without a name"))).toBe(true);
	});

	it("gives icons and tooltips the sha1 alu's brain computes over items.jsonl", async () => {
		const brain = aluItemsSha1(
			await readFile(join(out, "items.jsonl"), "utf8"),
		);
		const icons = IconsFile.parse(await json(join(out, "icons", "icons.json")));
		const meta = await json<{ tooltips: { itemsSha1: string } }>(
			join(out, "meta.json"),
		);
		expect(icons.itemsSha1).toBe(brain.sha1);
		expect(icons.count).toBe(brain.count);
		expect(meta.tooltips.itemsSha1).toBe(brain.sha1);
		expect(itemsSha1([{ id: "minecraft:stone", meta: 0 }])).toBe(
			createHash("sha1").update("minecraft:stone/0\n").digest("hex"),
		);
	});

	it("keys pages by alu's rule: GT by recipe map, the rest by handler class, duplicates numbered", async () => {
		const handlers = HandlersFile.parse(await json(join(out, "handlers.json")));
		expect(handlers.map((h) => `${h.key} ${h.read}`)).toEqual([
			"gt.recipe.assembler gregtech",
			"gt.recipe.centrifuge gregtech",
			"gt.recipe.dieselgeneratorfuels gregtech",
			"gt.recipe.fusionreactor gregtech",
			"gt.recipe.orphanmap gregtech",
			"codechicken.nei.recipe.ShapedRecipeHandler all",
			"codechicken.nei.recipe.ShapelessRecipeHandler all",
			"codechicken.nei.recipe.FurnaceRecipeHandler all",
			"codechicken.nei.recipe.FuelRecipeHandler all",
			"com.example.nei.MachineHandler all",
			"com.example.nei.MachineHandler#2 all",
			// NEI's id for this page is `craftingstation`; alu keys it by its class all the same.
			"tconstruct.plugins.nei.CraftingStationHandler per item, cut short",
		]);
		const macerator = recipes.filter(
			(r) => r.h === "com.example.nei.MachineHandler",
		);
		const pulverizer = recipes.filter(
			(r) => r.h === "com.example.nei.MachineHandler#2",
		);
		expect(macerator[0]?.out[0]).toMatchObject({ id: "example:dust", n: 2 });
		expect(pulverizer[0]?.out[0]).toMatchObject({ id: "example:dust", n: 3 });
		expect(handlers[0]?.machines).toEqual([
			{ id: "gregtech:gt.blockmachines", meta: 211 },
			{ id: "gregtech:gt.blockmachines", meta: 1170 },
		]);
		expect(handlers[0]?.mod).toBe("GregTech");
	});

	it("numbers duplicate pages in page-key order", async () => {
		const built = await buildFixture((file, lines) => {
			if (file === "client/nei-pages.jsonl")
				return [
					...lines,
					'{"index":10,"handlerClass":"com.example.nei.MachineHandler","overlay":"machine","name":"Grinder","mod":"example","grid":false,"read":"all","truncated":false,"recipes":1,"machines":[]}',
				];
			if (file === "client/nei-recipes.jsonl")
				return [
					...lines,
					'{"page":10,"in":[{"i":{"r":"minecraft:iron_ore","m":0,"n":1}}],"out":[{"i":{"r":"example:dust","m":2032,"n":4}}],"other":[]}',
				];
			return lines;
		});
		const { outDir } = await emit(built);
		const rows = await jsonLines<RecipeRow>(join(outDir, "recipes.jsonl"));
		const yields = Object.fromEntries(
			rows
				.filter((r) => r.h.startsWith("com.example.nei.MachineHandler"))
				.map((r) => [r.h, (r.out[0] as { n: number }).n]),
		);
		// Page keys …/grinder < …/macerator < …/pulverizer, as NEI would have met them.
		expect(yields).toEqual({
			"com.example.nei.MachineHandler": 4,
			"com.example.nei.MachineHandler#2": 2,
			"com.example.nei.MachineHandler#3": 3,
		});
	});

	it("sorts recipes by key, with the key in an additive field", () => {
		const keys = recipes.map((r) => r.key);
		expect(keys).toEqual([...keys].sort());
		expect(new Set(keys).size).toBe(keys.length);
		expect(recipes).toHaveLength(16);
	});

	it("writes slots in the shapes the brain's recipe loader reads", () => {
		const byOutput = (h: string, id: string) =>
			recipes.find(
				(r) => r.h === h && r.out.some((o) => "id" in o && o.id === id),
			);
		// Registry shaped crafting: g from the slot over the width (2 × 2 sticks, 1 × 2 torch).
		expect(
			byOutput(
				"codechicken.nei.recipe.ShapedRecipeHandler",
				"minecraft:stick",
			)?.in.map((s) => s.g),
		).toEqual([0, 4]);
		expect(
			byOutput(
				"codechicken.nei.recipe.ShapedRecipeHandler",
				"minecraft:torch",
			)?.in.map((s) => s.g),
		).toEqual([0, 3]);
		// Shapeless: no g, and the ore slot lists its members.
		expect(
			byOutput(
				"codechicken.nei.recipe.ShapelessRecipeHandler",
				"gregtech:gt.metaitem.01",
			)?.in,
		).toEqual([
			{
				ore: "plateIron",
				n: 1,
				any: [
					["gregtech:gt.metaitem.01", 17032],
					["IC2:itemPlates", 4],
				],
			},
			{ id: "minecraft:iron_ingot", meta: 0, n: 1 },
		]);
		// An NEI grid page: grid positions as drawn, the rest without one.
		expect(
			byOutput(
				"tconstruct.plugins.nei.CraftingStationHandler",
				"minecraft:torch",
			)?.in.map((s) => s.g),
		).toEqual([1, 4, undefined]);
		// GT: a programmed circuit is put in, not used up (n: 0); fluids in fin; EU/t and duration.
		const assembler = byOutput(
			"gt.recipe.assembler",
			"gregtech:gt.metaitem.01",
		);
		expect(assembler?.in[1]).toEqual({
			id: "gregtech:gt.integrated_circuit",
			meta: 1,
			n: 0,
		});
		expect(assembler?.fin).toEqual([
			{ f: "molten.steel", name: "Molten Steel", mb: 144 },
		]);
		expect(assembler).toMatchObject({ eut: 30 });
		// GT fluid alternatives: the first in fin, every one in the additive alt.
		expect(byOutput("gt.recipe.assembler", "minecraft:torch")?.fin).toEqual([
			{
				f: "molten.steel",
				name: "Molten Steel",
				mb: 72,
				alt: [
					{ f: "molten.steel", name: "Molten Steel", mb: 72 },
					{ f: "water", name: "water", mb: 144 },
				],
			},
		]);
		// Output chance in 0–1; an NBT stack whose name differs from the item line carries it.
		expect(byOutput("gt.recipe.centrifuge", "minecraft:sand")?.out).toEqual([
			{ id: "minecraft:clay_ball", meta: 0, n: 1, chance: 0.5 },
			{ id: "minecraft:sand", meta: 0, n: 1 },
		]);
		expect(byOutput("gt.recipe.assembler", "IC2:itemBatRE")?.out).toEqual([
			{ id: "IC2:itemBatRE", meta: 26, n: 1, name: "RE-Battery (charged)" },
		]);
		// GT's mHidden recipe is left out; fusion keeps its fluids on both sides.
		expect(
			recipes.some((r) => r.out.some((o) => "id" in o && o.meta === 32501)),
		).toBe(false);
		expect(summary.notes).toContain(
			"1 GT recipes marked hidden (mHidden) are left out, as NEI leaves them out",
		);
		expect(
			recipes.find((r) => r.h === "gt.recipe.fusionreactor")?.fout,
		).toEqual([{ f: "molten.steel", name: "Molten Steel", mb: 125 }]);
	});

	it("places line n's icon in cell n of sheet n / 4096, transparent where there is none", async () => {
		const icons = IconsFile.parse(await json(join(out, "icons", "icons.json")));
		expect(icons).toMatchObject({
			count: 5,
			files: ["icons-000.png"],
			missing: [3, 4],
			failed: 0,
		});
		const sheet = PNG.sync.read(
			await readFile(join(out, "icons", "icons-000.png")),
		);
		expect([sheet.width, sheet.height]).toEqual([2048, 2048]);
		const images = new DatabaseSync(fixture.images, { readOnly: true });
		const colour = (sha: string) => {
			const { png } = images
				.prepare("SELECT png FROM images WHERE sha256 = ?")
				.get(sha) as { png: Uint8Array };
			return [...PNG.sync.read(Buffer.from(png)).data.subarray(0, 4)];
		};
		const iconOf = (key: string) =>
			(
				images
					.prepare("SELECT image FROM icons WHERE kind = 'item' AND key = ?")
					.get(key) as { image: string }
			).image;
		const pixel = (n: number, dx: number, dy: number) => {
			const { x, y } = iconCellOf(n);
			const o = ((y + dy) * sheet.width + x + dx) * 4;
			return [...sheet.data.subarray(o, o + 4)];
		};
		const lines = [
			"minecraft:iron_ingot@0",
			"minecraft:planks@0",
			"gregtech:gt.metaitem.01@17032",
		];
		lines.forEach((key, n) => {
			// 2 × 2 solid colours, scaled to fill the 32 px cell.
			expect(pixel(n, 0, 0)).toEqual(colour(iconOf(key)));
			expect(pixel(n, 31, 31)).toEqual(colour(iconOf(key)));
		});
		for (const n of [3, 4]) expect(pixel(n, 16, 16)).toEqual([0, 0, 0, 0]);
		expect(pixel(5, 16, 16)).toEqual([0, 0, 0, 0]);
		expect(iconCellOf(32241)).toEqual({ sheet: 7, x: 1568, y: 1760 });
		images.close();
	});

	it("ties tooltips to item lines and derives structure text from the controller's tooltip", async () => {
		expect(await jsonLines(join(out, "tooltips.jsonl"))).toEqual([
			{ id: "minecraft:iron_ingot", meta: 0, tip: ["Fe"] },
		]);
		const structures = await jsonLines<StructureRow>(
			join(out, "structures.jsonl"),
		);
		expect(structures.map((s) => s.tiers)).toEqual([[1], [2, 3]]);
		expect(structures[0]).toMatchObject({
			id: "gregtech:gt.blockmachines",
			meta: 1170,
			controller: [1, 0, 0],
			palette: [
				{ id: "minecraft:air", meta: 0 },
				{ id: "gregtech:gt.blockcasings2", meta: 0 },
				{ id: "gregtech:gt.blockmachines", meta: 1170 },
			],
			blocks: [
				{ id: "gregtech:gt.blockcasings2", meta: 0, n: 5 },
				{ id: "gregtech:gt.blockmachines", meta: 1170, n: 1 },
			],
			info: ["Controller block for the Assembling Machine"],
		});
		// The description goes on the controller's first line only, as alu writes it.
		expect(structures[1]?.info).toBeUndefined();
	});

	it("is byte-identical when emitted twice", async () => {
		const again = await emit(fixture);
		const a = await filesOf(out);
		const b = await filesOf(again.outDir);
		expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
		for (const [file, bytes] of a)
			expect([file, b.get(file)?.equals(bytes)]).toEqual([file, true]);
	});

	it("refuses a database of another release and writes nothing", async () => {
		const outDir = join(await tempDir("other"), "packdata");
		expect(() =>
			emitPackdata({
				dataPath: fixture.data,
				imagesPath: null,
				outDir,
				release: "2.9.4",
			}),
		).toThrow(/is release 2\.9\.3, not 2\.9\.4/);
		await expect(filesOf(outDir)).rejects.toThrow();
	});
});

describe("an item NEI lists only with NBT", () => {
	it("takes its name and icon from its stack", async () => {
		const built = await buildFixture((file, lines) =>
			file === "client/nei-items.jsonl" || file === "client/names.en_US.jsonl"
				? lines.filter((l) => !l.includes('"r":"IC2:itemBatRE","m":26,"n":1}'))
				: lines,
		);
		const { outDir } = await emit(built);
		expect(checkPackdata(outDir).errors).toEqual([]);
		const items = await jsonLines<{
			id: string;
			name: string;
			variants?: number;
		}>(join(outDir, "items.jsonl"));
		const battery = items.findIndex((i) => i.id === "IC2:itemBatRE");
		// After the NEI-ordered lines, since a stack keeps no list position.
		expect(battery).toBe(items.length - 1);
		expect(items[battery]).toEqual({
			id: "IC2:itemBatRE",
			meta: 26,
			name: "RE-Battery (charged)",
		});
		const icons = IconsFile.parse(
			await json(join(outDir, "icons", "icons.json")),
		);
		expect(icons.missing).not.toContain(battery);
		// Its 4 × 2 icon keeps its aspect: centred rows, clear above and below.
		const sheet = PNG.sync.read(
			await readFile(join(outDir, "icons", "icons-000.png")),
		);
		const { x, y } = iconCellOf(battery);
		const alpha = (dy: number) =>
			sheet.data[((y + dy) * sheet.width + x + 16) * 4 + 3];
		expect([alpha(0), alpha(16), alpha(31)]).toEqual([0, 255, 0]);
	});
});

describe("a build of the server side only", () => {
	it("writes the server's files and skips the rest with the collector status", async () => {
		// Neither the client side nor the static stage: what a server-only export publishes.
		const built = await buildFixture(undefined, ["server"]);
		const { outDir, summary } = await emit(built);
		expect(checkPackdata(outDir).errors).toEqual([]);
		expect([...(await filesOf(outDir)).keys()].sort()).toEqual([
			"carving.jsonl",
			"handlers.json",
			"meta.json",
			"recipes.jsonl",
		]);
		const skipped = Object.fromEntries(
			summary.skipped.map((s) => [s.file, s.reason]),
		);
		expect(skipped["items.jsonl"]).toBe(
			"no item has a name (client nei-items: absent, names: absent)",
		);
		expect(Object.keys(skipped).sort()).toEqual([
			"blocks.jsonl",
			"guide.jsonl",
			"icons/icons.json",
			"items.jsonl",
			"questlines.json",
			"quests.jsonl",
			"structures.jsonl",
			"textures/atlas.json",
			"tooltips.jsonl",
		]);
		expect(skipped["quests.jsonl"]).toBe(
			"no quest book (static quests: absent)",
		);
		// Without items.jsonl the recipes still name items by id.
		const rows = await jsonLines<RecipeRow>(join(outDir, "recipes.jsonl"));
		expect(rows.length).toBeGreaterThan(0);
	});

	it("skips icons and textures when no images.sqlite is given", async () => {
		const outDir = await tempDir("noimages");
		const summary = emitPackdata({
			dataPath: fixture.data,
			imagesPath: null,
			outDir,
		});
		expect(
			summary.skipped.find((s) => s.file === "icons/icons.json")?.reason,
		).toBe("no images.sqlite given");
		expect((await filesOf(outDir)).has("icons/icons.json")).toBe(false);
	});
});

describe("--name-lang", () => {
	it("writes every name in that language with en_US as the fallback, and en where it differs", async () => {
		const dir = await tempDir("zh");
		const data = join(dir, "data.sqlite");
		await copyFile(fixture.data, data);
		const db = new DatabaseSync(data);
		const id = (kind: string, key: string) =>
			(
				db
					.prepare("SELECT id FROM subjects WHERE kind = ? AND key = ?")
					.get(kind, key) as { id: number }
			).id;
		const add = db.prepare(
			"INSERT INTO names VALUES (?, 'zh_CN', ?, 'translations')",
		);
		add.run(id("item", "minecraft:iron_ingot@0"), "铁锭");
		add.run(id("fluid", "molten.steel"), "熔融钢");
		db.close();
		const outDir = await tempDir("zh-out");
		const summary = emitPackdata({
			dataPath: data,
			imagesPath: fixture.images,
			outDir,
			nameLang: "zh_CN",
		});
		expect(checkPackdata(outDir).errors).toEqual([]);
		const items = await jsonLines(join(outDir, "items.jsonl"));
		expect(items[0]).toMatchObject({ name: "铁锭", en: "Iron Ingot" });
		expect(items[1]).toEqual({
			id: "minecraft:planks",
			meta: 0,
			name: "Oak Wood Planks",
			ores: ["plankWood"],
		});
		const rows = await jsonLines<RecipeRow>(join(outDir, "recipes.jsonl"));
		expect(
			rows
				.flatMap((r) => r.fin ?? [])
				.filter((f) => f.f === "molten.steel")
				.map((f) => f.name),
		).toContain("熔融钢");
		expect(summary.nameLang).toBe("zh_CN");
		expect(summary.notes.some((n) => n.includes("no zh_CN names"))).toBe(false);
	});

	it("says so when the build has no names in that language", async () => {
		const { summary } = await emit(fixture, { nameLang: "zh_CN" });
		expect(summary.notes).toContain(
			"the build has no zh_CN names; every name is en_US",
		);
	});
});

describe("an output directory with files of another producer", () => {
	const guide =
		'{"book":"gregtech","lang":"en_us","path":"a.md","title":"A","text":"# A"}\n';
	/** A directory where alu's make-packdata.py already wrote a guide and its meta.json section. */
	const shared = async () => {
		const outDir = await tempDir("shared");
		await writeFile(join(outDir, "guide.jsonl"), guide);
		await writeFile(
			join(outDir, "meta.json"),
			JSON.stringify({ guide: { format: 1, pages: 1 } }),
		);
		return outDir;
	};

	it("leaves them and their meta.json sections as they were when the build has no such data", async () => {
		const built = await buildFixture(undefined, ["server", "client"]);
		const outDir = await shared();
		const summary = emitPackdata({
			dataPath: built.data,
			imagesPath: built.images,
			outDir,
		});
		expect(summary.kept).toEqual(["guide.jsonl"]);
		expect(await readFile(join(outDir, "guide.jsonl"), "utf8")).toBe(guide);
		const meta = await json<Record<string, unknown>>(join(outDir, "meta.json"));
		expect(meta.guide).toEqual({ format: 1, pages: 1 });
		expect(Object.keys(meta)).toEqual(
			expect.arrayContaining(["almanac", "nei", "icons", "tooltips"]),
		);
		expect(checkPackdata(outDir).errors).toEqual([]);
	});

	it("replaces a file and its section when the build has that data", async () => {
		const outDir = await shared();
		const summary = emitPackdata({
			dataPath: fixture.data,
			imagesPath: fixture.images,
			outDir,
		});
		expect(summary.kept).toEqual([]);
		expect(await readFile(join(outDir, "guide.jsonl"), "utf8")).toBe(
			await readFile(join(out, "guide.jsonl"), "utf8"),
		);
		const meta = await json<Record<string, Record<string, unknown>>>(
			join(outDir, "meta.json"),
		);
		expect(meta.guide).toMatchObject({
			format: 1,
			pages: 3,
			parentsUnknown: 1,
		});
		expect(checkPackdata(outDir).errors).toEqual([]);
	});
});

describe("checkPackdata", () => {
	it("finds what breaks the one item ordering and the page keys", async () => {
		const { outDir } = await emit(fixture);
		const iconsPath = join(outDir, "icons", "icons.json");
		const icons = await json<Record<string, unknown>>(iconsPath);
		await writeFile(iconsPath, JSON.stringify({ ...icons, count: 4 }));
		const tooltips = join(outDir, "tooltips.jsonl");
		await writeFile(
			tooltips,
			'{"id":"minecraft:stick","meta":0,"tip":["x"]}\n{"id":"minecraft:iron_ingot","meta":0,"tip":["Fe"]}\n',
		);
		const recipesPath = join(outDir, "recipes.jsonl");
		const lines = (await readFile(recipesPath, "utf8"))
			.split("\n")
			.filter((l) => l !== "");
		await writeFile(
			recipesPath,
			`${[...lines.slice(1), lines[0]].join("\n")}\n`,
		);
		const errors = checkPackdata(outDir).errors;
		expect(errors).toEqual(
			expect.arrayContaining([
				"icons/icons.json: count 4, items.jsonl has 5 lines",
				"tooltips.jsonl:2: out of items.jsonl order",
				expect.stringMatching(
					/^recipes\.jsonl:16: key [0-9a-f]{16} is not after/,
				),
			]),
		);
	});
});
