import { appendFile, cp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	APPLICATION_ID,
	naturalKey,
	raw,
	SCHEMA_VERSION,
} from "@gtnh-almanac/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { type BuildReport, buildRelease } from "../src/build.ts";
import { canonicalMapId } from "../src/collect.ts";
import { SOURCES } from "../src/sources.ts";
import { copyFixture, FIXTURE_RAW, tempDir } from "./helpers.ts";

let out: string;
let report: BuildReport;
let db: DatabaseSync;
const all = (sql: string, ...params: (string | number)[]) =>
	db
		.prepare(sql)
		.all(...params)
		.map((r) => ({ ...r }));
const one = (sql: string, ...params: (string | number)[]) => ({
	...db.prepare(sql).get(...params),
});
const slotsOf = (key: string) =>
	all(
		"SELECT side, slot, kind, key, amount, consumed, chance FROM slot_view WHERE recipe = ? ORDER BY side, slot",
		key,
	);
const recipesIn = (category: string) =>
	all(
		"SELECT r.key, r.natural, r.eut, r.ticks, r.copies, r.display_only, r.hidden, r.width, r.height, r.extra FROM recipes r JOIN subjects c ON c.id = r.category WHERE c.key = ? ORDER BY r.ticks, r.key",
		category,
	);

beforeAll(async () => {
	out = await tempDir("build");
	report = await buildRelease({
		rawDir: FIXTURE_RAW,
		outDir: out,
		dataset: { channel: "stable" },
	});
	db = new DatabaseSync(join(out, "data.sqlite"), { readOnly: true });
});

describe("the fixture build", () => {
	it("is a sound file with the dataset identity set", () => {
		expect(report.integrity).toEqual([]);
		expect(report.collisions).toEqual({ recipes: [], categories: [] });
		expect(report.invalid).toEqual({});
		expect(one("PRAGMA application_id")).toEqual({
			application_id: APPLICATION_ID,
		});
		expect(one("PRAGMA user_version")).toEqual({
			user_version: SCHEMA_VERSION,
		});
		const dataset = Object.fromEntries(
			all("SELECT key, value FROM dataset").map((r) => [r.key, r.value]),
		);
		expect(dataset).toMatchObject({
			release: "2.9.3",
			channel: "stable",
			minecraft: "1.7.10",
			languages: '["en_US"]',
			content_hash: report.contentHash,
		});
	});

	it("merges exact duplicates into copies and keeps recipes that differ in ticks", () => {
		const assembler = recipesIn("gt:gt.recipe.assembler").filter(
			(r) => r.eut === 30,
		);
		expect(assembler.map((r) => [r.ticks, r.copies, r.display_only])).toEqual([
			[100, 1, 0],
			[200, 2, 0],
		]);
	});

	it("turns an exact ore member set into an ore slot, and GT's zero-size stack into a non-consumed input", () => {
		const [recipe] = recipesIn("gt:gt.recipe.assembler").filter(
			(r) => r.ticks === 200,
		);
		expect(slotsOf(recipe?.key as string)).toEqual([
			{
				side: "in",
				slot: 0,
				kind: "ore",
				key: "plateIron",
				amount: 4,
				consumed: 1,
				chance: null,
			},
			{
				side: "in",
				slot: 1,
				kind: "item",
				key: "gregtech:gt.integrated_circuit@1",
				amount: 1,
				consumed: 0,
				chance: null,
			},
			{
				side: "in",
				slot: 2,
				kind: "fluid",
				key: "molten.steel",
				amount: 144,
				consumed: 1,
				chance: null,
			},
			{
				side: "out",
				slot: 0,
				kind: "item",
				key: "gregtech:gt.metaitem.01@32500",
				amount: 1,
				consumed: 1,
				chance: null,
			},
		]);
	});

	it("keeps array positions after an empty one, and stores chance 10000 as always", () => {
		const [recipe] = recipesIn("gt:gt.recipe.assembler").filter(
			(r) => r.hidden === 1,
		);
		expect(
			slotsOf(recipe?.key as string).map((s) => [
				s.side,
				s.slot,
				s.key,
				s.chance,
			]),
		).toEqual([
			["in", 0, "circuitBasic", null],
			["in", 2, "minecraft:iron_ingot@0", null],
			["out", 0, "gregtech:gt.metaitem.01@32501", null],
			["out", 1, "gregtech:gt.metaitem.02@100", 2500],
		]);
	});

	it("makes NEI-listed NBT a stack subject and keeps other NBT as slot data", () => {
		const [recipe] = recipesIn("gt:gt.recipe.assembler").filter(
			(r) => r.eut === 16,
		);
		const slots = all(
			"SELECT side, s.kind, s.key, sl.nbt FROM slots sl JOIN subjects s ON s.id = sl.subject WHERE sl.recipe = (SELECT id FROM recipes WHERE key = ?) ORDER BY side, slot",
			recipe?.key as string,
		);
		expect(slots).toEqual([
			{ side: "in", kind: "choice", key: "86f4d551f5470af5", nbt: null },
			{
				side: "in",
				kind: "item",
				key: "minecraft:written_book@0",
				nbt: '{"pages":{"list":[{"str":"one"}]},"title":{"str":"Notes"}}',
			},
			{
				side: "out",
				kind: "stack",
				key: "IC2:itemBatRE@26#c290391234fd9207",
				nbt: null,
			},
		]);
		expect(
			one(
				"SELECT name FROM names n JOIN subjects s ON s.id = n.subject WHERE s.key = ?",
				"IC2:itemBatRE@26#c290391234fd9207",
			),
		).toEqual({ name: "RE-Battery (charged)" });
	});

	it("resolves a wildcard input to the ore with that exact member set, or else to a one-member choice", () => {
		const crafting = recipesIn("minecraft:crafting");
		const sticks = crafting.find((r) => r.width === 2);
		expect(
			slotsOf(sticks?.key as string).map((s) => [
				s.side,
				s.slot,
				s.kind,
				s.key,
			]),
		).toEqual([
			["in", 0, "ore", "plankWood"],
			["in", 3, "ore", "plankWood"],
			["out", 0, "item", "minecraft:stick@0"],
		]);
		const torch = crafting.find((r) => r.width === 1);
		const [wool] = slotsOf(torch?.key as string);
		expect(
			all(
				"SELECT m.key FROM choice_members c JOIN subjects s ON s.id = c.choice JOIN subjects m ON m.id = c.member WHERE s.key = ?",
				wool?.key as string,
			),
		).toEqual([{ key: "minecraft:wool@32767" }]);
		expect(all("SELECT 1 FROM items WHERE meta = 32767")).toEqual([]);
	});

	it("keeps each alternative's own amount when it differs from the slot's, and reads empty NBT as none", () => {
		const [recipe] = recipesIn("gt:gt.recipe.assembler").filter(
			(r) => r.eut === 8,
		);
		const [fluids, stick] = slotsOf(recipe?.key as string);
		expect([fluids?.kind, fluids?.amount, stick?.key]).toEqual([
			"choice",
			72,
			"minecraft:stick@0",
		]);
		expect(
			all(
				"SELECT m.kind, m.key, c.amount FROM choice_members c JOIN subjects s ON s.id = c.choice JOIN subjects m ON m.id = c.member WHERE s.key = ? ORDER BY c.ordinal",
				fluids?.key as string,
			),
		).toEqual([
			{ kind: "fluid", key: "molten.steel", amount: null },
			{ kind: "fluid", key: "water", amount: 144 },
		]);
		expect(
			one(
				"SELECT nbt FROM slots WHERE recipe = (SELECT id FROM recipes WHERE key = ?) AND side = 'in' AND slot = 1",
				recipe?.key as string,
			),
		).toEqual({ nbt: null });
	});

	it("sorts the outputs of GT maps whose output order is unstable, so a reordering is one recipe", () => {
		const centrifuge = recipesIn("gt:gt.recipe.centrifuge");
		expect(centrifuge.map((r) => r.copies)).toEqual([2]);
		expect(
			slotsOf(centrifuge[0]?.key as string)
				.filter((s) => s.side === "out")
				.map((s) => [s.slot, s.key]),
		).toEqual([
			[0, "minecraft:clay_ball@0"],
			[1, "minecraft:sand@0"],
		]);
	});

	it("keeps each output's index in the game's list, unless the game changes the order between launches", async () => {
		const raw = await tempDir("positions-raw");
		await cp(FIXTURE_RAW, raw, { recursive: true });
		const centrifuge = (r: string, m: number) => ({
			type: "recipe",
			map: "gt.recipe.centrifuge",
			in: [{ i: { r, m, n: 1 } }],
			out: [
				{ i: { r: "minecraft:sand", m: 0, n: 1 } },
				{ i: { r: "minecraft:clay_ball", m: 0, n: 1 }, chance: 1111 },
			],
			eut: 5,
			ticks: 400,
			special: 0,
			fake: false,
			hidden: false,
		});
		await appendFile(
			join(raw, "server", "gregtech-maps.jsonl"),
			`${[centrifuge("minecraft:gravel", 0), centrifuge("MagicBees:comb", 3)]
				.map((r) => JSON.stringify(r))
				.join("\n")}\n`,
		);
		const dir = await tempDir("positions");
		await buildRelease({
			rawDir: raw,
			outDir: dir,
			dataset: { channel: "stable" },
		});
		const db = new DatabaseSync(join(dir, "data.sqlite"), { readOnly: true });
		const outputs = (input: string) =>
			db
				.prepare(
					`SELECT o.slot, su.key, o.position FROM slots o JOIN subjects su ON su.id = o.subject
           WHERE o.side = 'out' AND o.recipe IN (SELECT i.recipe FROM slots i JOIN subjects s ON s.id = i.subject
             JOIN recipes r ON r.id = i.recipe JOIN subjects c ON c.id = r.category
             WHERE i.side = 'in' AND s.key = ? AND c.key = 'gt:gt.recipe.centrifuge') ORDER BY o.slot`,
				)
				.all(input)
				.map((r) => [r.slot, r.key, r.position]);
		const unknown = [
			[0, "minecraft:clay_ball@0", null],
			[1, "minecraft:sand@0", null],
		];
		expect(outputs("minecraft:gravel@0")).toEqual([
			[0, "minecraft:clay_ball@0", 1],
			[1, "minecraft:sand@0", 0],
		]);
		expect(outputs("MagicBees:comb@3")).toEqual(unknown);
		// Two merged copies that disagree.
		expect(outputs("minecraft:dirt@0")).toEqual(unknown);
		db.close();
	});

	it("keeps the GregTech recipe category of every merged copy", () => {
		const names = (key: unknown) =>
			all(
				"SELECT g.name FROM gt_recipe_categories g JOIN recipes r ON r.id = g.recipe WHERE r.key = ? ORDER BY g.name",
				key as string,
			).map((r) => r.name);
		expect(
			recipesIn("gt:gt.recipe.centrifuge").map((r) => names(r.key)),
		).toEqual([
			["gt.recipe.category.centrifuge_recycling", "gt.recipe.centrifuge"],
		]);
		expect(names(recipesIn("gt:gt.recipe.fusionreactor")[0]?.key)).toEqual([]);
	});

	it("keeps identity fields in extra and clamps negative EU/t", () => {
		expect(recipesIn("gt:gt.recipe.fusionreactor").map((r) => r.extra)).toEqual(
			['{"fusion_threshold":160000000}'],
		);
		expect(
			recipesIn("gt:gt.recipe.dieselgeneratorfuels").map((r) => r.eut),
		).toEqual([0]);
		expect(report.notes).toContain("1 recipes with negative EU/t clamped to 0");
		expect(report.notes).toContain('oredict: 1 ore name "" left out');
	});

	it("sorts NEI slots, so permutation order does not split a recipe", () => {
		const [macerated] = recipesIn(
			"nei:com.example.nei.MachineHandler/machine/macerator",
		);
		expect(macerated?.copies).toBe(2);
		expect(
			slotsOf(macerated?.key as string).map((s) => [s.side, s.slot, s.key]),
		).toEqual([
			["in", 0, "minecraft:iron_ore@0"],
			["out", 0, "example:dust@2032"],
			["out", 1, "minecraft:cobblestone@0"],
		]);
	});

	it("leaves out the slots where a page shows a rotating example, so a later capture is the same recipe", async () => {
		const [fuel] = recipesIn(
			"nei:codechicken.nei.recipe.FuelRecipeHandler/fuel",
		);
		expect(slotsOf(fuel?.key as string).map((s) => [s.side, s.kind])).toEqual([
			["other", "choice"],
		]);
		expect(report.notes).toContain(
			"nei-recipes: 2 slots showing a rotating example left out",
		);

		const later = await copyFixture((file, lines) =>
			file !== "client/nei-recipes.jsonl"
				? lines
				: lines.map((line) => {
						const r = JSON.parse(line);
						if (r.page !== 2) return line;
						const cobble = { i: { r: "minecraft:cobblestone", m: 0, n: 1 } };
						return JSON.stringify({ ...r, in: [cobble], out: [cobble] });
					}),
		);
		const outDir = await tempDir("rotated");
		await buildRelease({
			rawDir: later,
			outDir,
			dataset: { channel: "stable" },
		});
		const rotated = new DatabaseSync(join(outDir, "data.sqlite"), {
			readOnly: true,
		});
		expect(
			rotated.prepare("SELECT key FROM recipes ORDER BY key").all(),
		).toEqual(db.prepare("SELECT key FROM recipes ORDER BY key").all());
		rotated.close();
	});

	it("stores one key for a bee and for a loot disk, however an export shows them", async () => {
		const stack = (r: string, m: number, nbt?: object) => ({
			i: { r, m, n: 1, ...(nbt === undefined ? {} : { nbt }) },
		});
		const disk = { "oc:lootFactory": { str: "OpenComputers:openos" } };
		const comb = stack("Forestry:beeCombs", 0);
		const honey = stack("Forestry:honeyDrop", 0);
		const bee = "net.bdew.neiaddons.forestry.bees.BeeProduceHandler";
		const keysOf = async (combIsResult: boolean, diskListed: boolean) => {
			const rawDir = await copyFixture((file, lines) => {
				if (file === "client/nei-pages.jsonl") {
					const page = {
						index: 10,
						handlerClass: bee,
						name: "Bee Products",
						grid: false,
						read: "all",
						truncated: false,
						recipes: 2,
						machines: [],
					};
					return [...lines, JSON.stringify(page)];
				}
				if (file === "client/nei-recipes.jsonl")
					return [
						...lines,
						JSON.stringify({
							page: 10,
							in: [stack("Forestry:beeQueenGE", 0)],
							out: [combIsResult ? comb : honey],
							other: [combIsResult ? honey : comb],
						}),
						JSON.stringify({
							page: 10,
							in: [stack("minecraft:stick", 0)],
							out: [stack("OpenComputers:item", 4, disk)],
							other: [],
						}),
					];
				if (file === "client/nei-items.jsonl" && diskListed)
					return [
						...lines,
						JSON.stringify({
							index: 999,
							stack: { r: "OpenComputers:item", m: 4, n: 1, nbt: disk },
							maxStack: 1,
							block: false,
							mod: "OpenComputers",
						}),
					];
				return lines;
			});
			const outDir = await tempDir("bees");
			await buildRelease({ rawDir, outDir, dataset: { channel: "stable" } });
			const built = new DatabaseSync(join(outDir, "data.sqlite"), {
				readOnly: true,
			});
			const rows = built
				.prepare(
					"SELECT s.recipe, s.side, s.kind FROM slot_view s JOIN recipes r ON r.key = s.recipe JOIN subjects c ON c.id = r.category WHERE c.key = ? ORDER BY 1, 2, 3",
				)
				.all(`nei:${bee}`)
				.map((r) => ({ ...r }));
			built.close();
			return rows;
		};
		const first = await keysOf(true, true);
		expect(first.map((r) => r.side)).not.toContain("other");
		expect(first).toHaveLength(5);
		expect(await keysOf(false, false)).toEqual(first);
	});

	it("writes ore veins, small ores and underground fluids with their dimensions", () => {
		const all = (sql: string) =>
			db
				.prepare(sql)
				.all()
				.map((r) => Object.values(r));
		expect(all("SELECT vein, name, weight, min_y FROM ore_veins")).toEqual([
			["ore.mix.iron", "Iron Vein", 120, 10],
		]);
		expect(
			all(
				"SELECT v.role, v.material, s.key FROM vein_members v LEFT JOIN subjects s ON s.id = v.subject ORDER BY v.role",
			),
		).toEqual([
			["primary", "Iron", "minecraft:iron_ore@0"],
			["sporadic", "Mystery", null],
		]);
		expect(
			all("SELECT dim, min_y, max_y FROM vein_dimensions ORDER BY dim"),
		).toEqual([
			["Moon", 10, 40],
			["Overworld", 5, 60],
		]);
		expect(
			all(
				"SELECT d.small, d.dim, s.key FROM small_ore_dimensions d JOIN small_ore_drops p ON p.small = d.small JOIN subjects s ON s.id = p.subject",
			),
		).toEqual([["ore.small.iron", "Overworld", "minecraft:iron_ingot@0"]]);
		expect(
			all(
				"SELECT u.dim, s.key, u.chance, u.max_amount FROM underground_fluids u JOIN subjects s ON s.id = u.fluid",
			),
		).toEqual([["Moon", "steam", 3333, 700]]);
	});

	it("writes Thaumcraft recipes with aspects and research in extra", () => {
		const [arcane] = recipesIn("thaumcraft:arcane");
		expect([arcane?.width, arcane?.height, arcane?.extra]).toEqual([
			2,
			1,
			'{"aspect.ignis":5,"aspect.ordo":2,"research":"BASIC"}',
		]);
		expect(recipesIn("thaumcraft:infusion")[0]?.extra).toBe(
			'{"aspect.terra":16,"instability":3,"research":"INFUSE"}',
		);
		// The essentia of example:unseen is left out: nothing else knows the item.
		expect(recipesIn("thaumcraft:essentia-smelting")).toHaveLength(1);
		expect(
			all("SELECT 1 FROM items WHERE registry = 'example:unseen'"),
		).toEqual([]);
	});

	it("keys bees, crops and mobs by their game name", () => {
		const [bee] = recipesIn("forestry:bees");
		expect([bee?.key, bee?.natural, bee?.ticks]).toEqual([
			naturalKey("forestry:bees", "forestry.speciesForest"),
			"forestry.speciesForest",
			550,
		]);
		expect(
			slotsOf(bee?.key as string).map((s) => [s.side, s.slot, s.key, s.chance]),
		).toEqual([
			["in", 0, "minecraft:dirt@0", null],
			["other", 0, "minecraft:iron_ingot@0", 100],
			["out", 0, "minecraft:dirt@0", 500],
			["out", 1, "minecraft:sand@0", 3000],
		]);
		expect(recipesIn("ic2:crops")[0]?.natural).toBe("IC2:wheat");
		const [crop] = recipesIn("cropsnh:crops");
		expect(crop?.natural).toBe("cropsnh:oreberry");
		// Seed 0, soil 1 (none here), block under it 2.
		expect(
			slotsOf(crop?.key as string)
				.filter((s) => s.side === "in")
				.map((s) => [s.slot, s.key, s.consumed]),
		).toEqual([
			[0, "minecraft:iron_ingot@0", 0],
			[2, "minecraft:dirt@0", 0],
		]);
		expect(
			all(
				"SELECT r.natural, d.slot, d.type, d.looting, d.enchant, d.damages, d.conditions FROM mob_drops d JOIN recipes r ON r.id = d.recipe ORDER BY d.slot",
			).map((r) => Object.values(r)),
		).toEqual([
			["Zombie", 0, "Rare", 1, null, null, '["NonPlayerEntity"]'],
			["Zombie", 1, "Normal", 0, 30, "[[0,1]]", null],
		]);
	});

	it("joins overclocks to the recipes that share their input", () => {
		const [centrifuge] = recipesIn("gt:gt.recipe.centrifuge");
		expect(
			all(
				"SELECT r.key, o.tier, o.ticks, o.eut, o.config_key FROM recipe_overclocks o JOIN recipes r ON r.id = o.recipe ORDER BY r.key, o.tier",
			).map((r) => Object.values(r)),
		).toEqual([
			[centrifuge?.key, 0, 128, 5, null],
			[centrifuge?.key, 1, 64, 20, null],
		]);
	});

	it("keeps NEI grid positions and numbers the rest from 9", () => {
		const [station] = recipesIn(
			"nei:craftingstation/tconstruct.plugins.nei.CraftingStationHandler",
		);
		expect(
			slotsOf(station?.key as string)
				.filter((s) => s.side === "in")
				.map((s) => [s.slot, s.kind]),
		).toEqual([
			[1, "item"],
			[4, "item"],
			[9, "choice"],
		]);
		expect(
			one(
				"SELECT read_mode, truncated, grid FROM categories c JOIN subjects s ON s.id = c.subject WHERE s.key = 'nei:craftingstation/tconstruct.plugins.nei.CraftingStationHandler'",
			),
		).toEqual({ read_mode: "per-item", truncated: 1, grid: 1 });
	});

	it("takes registry families from the server and leaves their NEI pages to the cross-check", () => {
		const categories = all(
			"SELECT s.key, c.source, c.family FROM categories c JOIN subjects s ON s.id = c.subject ORDER BY s.key",
		).map((r) => r.key);
		expect(categories).toEqual([
			"cropsnh:crops",
			"forestry:bees",
			"gt:gt.recipe.assembler",
			"gt:gt.recipe.centrifuge",
			"gt:gt.recipe.dieselgeneratorfuels",
			"gt:gt.recipe.fusionreactor",
			"gt:gt.recipe.orphanmap",
			"ic2:crops",
			"kubatech:mobs",
			"minecraft:crafting",
			"minecraft:smelting",
			"nei:codechicken.nei.recipe.FuelRecipeHandler/fuel",
			"nei:com.example.nei.MachineHandler/machine/macerator",
			"nei:com.example.nei.MachineHandler/machine/pulverizer",
			"nei:craftingstation/tconstruct.plugins.nei.CraftingStationHandler",
			"thaumcraft:arcane",
			"thaumcraft:essentia-smelting",
			"thaumcraft:infusion",
		]);
		expect(report.crossCheck?.families).toEqual({
			"minecraft:crafting": { server: 3, nei: 1 },
			"minecraft:smelting": { server: 1, nei: 0 },
		});
		expect(
			all(
				"SELECT s.key, cm.ordinal, cm.multiblock FROM category_machines cm JOIN subjects s ON s.id = cm.machine WHERE cm.category = (SELECT id FROM subjects WHERE key = 'gt:gt.recipe.assembler') ORDER BY cm.ordinal",
			),
		).toEqual([
			{ key: "gregtech:gt.blockmachines@211", ordinal: 0, multiblock: 0 },
			{ key: "gregtech:gt.blockmachines@1170", ordinal: 1, multiblock: 1 },
		]);
	});

	it("fills the item catalog from NEI and adds recipe-only items with in_nei = 0", () => {
		expect(
			one(
				"SELECT in_nei, nei_index, max_stack, block, mod_id, unlocalized FROM items WHERE registry = 'minecraft:planks' AND meta = 0",
			),
		).toEqual({
			in_nei: 1,
			nei_index: 1,
			max_stack: 64,
			block: 1,
			mod_id: "minecraft",
			unlocalized: "tile.wood.oak",
		});
		expect(
			one(
				"SELECT in_nei, max_stack, block, mod_id FROM items WHERE registry = 'minecraft:iron_ore'",
			),
		).toEqual({ in_nei: 0, max_stack: null, block: null, mod_id: "minecraft" });
		expect(
			all(
				"SELECT item, name_en FROM item_view WHERE name_en IS NOT NULL ORDER BY item",
			).length,
		).toBe(5);
	});

	it("searches names with the trigram index", () => {
		expect(
			all(
				"SELECT kind, key FROM search WHERE search MATCH ? ORDER BY key",
				"Iron",
			),
		).toEqual([
			{ kind: "item", key: "gregtech:gt.metaitem.01@17032" },
			{ kind: "item", key: "minecraft:iron_ingot@0" },
		]);
	});

	it("records every collector, with absent rows for the ones a side did not report", async () => {
		const rows = all(
			"SELECT side, collector, status FROM collectors ORDER BY side, collector",
		);
		expect(rows).toContainEqual({
			side: "client",
			collector: "nei-recipes",
			status: "partial",
		});
		expect(rows.length).toBe(27);
		expect(
			JSON.parse(await readFile(join(out, "report.json"), "utf8")).contentHash,
		).toBe(report.contentHash);
	});
});

describe("the source table", () => {
	it("names every raw collector exactly once", () => {
		expect(SOURCES.map((s) => s.collector).sort()).toEqual(
			[
				...Object.keys(raw.RAW_COLLECTORS),
				...Object.keys(raw.RAW_STATIC_COLLECTORS),
			].sort(),
		);
	});
});

describe("category aliases", () => {
	it("maps pre-2.9.0 GT++ recipe maps to their canonical 2.9.0+ ids", () => {
		expect(canonicalMapId("gtpp.recipe.alloyblastsmelter", "2.8.4")).toBe(
			"gt.recipe.alloyblastsmelter",
		);
		expect(canonicalMapId("gtpp.recipe.alloyblastsmelter", "2.9.0")).toBe(
			"gtpp.recipe.alloyblastsmelter",
		);
		expect(canonicalMapId("gtpp.recipe.thermalgeneratorfuel", "2.8.4")).toBe(
			"gt.recipe.thermalboiler",
		);
		expect(canonicalMapId("gtpp.recipe.spargetower", "2.7.4")).toBe(
			"gt.recipe.lftr.sparging",
		);
		expect(canonicalMapId("gtpp.recipe.lftr.sparging", "2.8.4")).toBe(
			"gt.recipe.lftr.sparging",
		);
	});
});
