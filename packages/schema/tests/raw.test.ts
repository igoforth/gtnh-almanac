import { describe, expect, it } from "vitest";
import { raw } from "../src/index.ts";

describe("raw record schemas", () => {
	it("accept the stack, fluid and alternative forms", () => {
		expect(
			raw.Ingredient.safeParse({ r: "minecraft:stick", m: 0, n: 4 }).success,
		).toBe(true);
		expect(raw.Ingredient.safeParse({ f: "water", l: 1000 }).success).toBe(
			true,
		);
		expect(
			raw.Ingredient.safeParse({
				any: [
					{ r: "a:b", m: 0, n: 1 },
					{ f: "water", l: 1 },
				],
				n: 1,
			}).success,
		).toBe(true);
	});

	it("reject runtime-id shapes and out-of-range values", () => {
		expect(raw.StackForm.safeParse({ r: "a:b", m: 40000, n: 1 }).success).toBe(
			false,
		);
		expect(raw.StackForm.safeParse({ id: 4096, m: 0, n: 1 }).success).toBe(
			false,
		);
		expect(
			raw.Slot.safeParse({ i: { r: "a:b", m: 0, n: 1 }, chance: 10001 })
				.success,
		).toBe(false);
		expect(raw.AltForm.safeParse({ any: [], n: 1 }).success).toBe(false);
	});

	it("tell GT map records from recipe records", () => {
		const map = raw.GtRecord.parse({
			type: "map",
			id: "gt.recipe.assembler",
			machines: [],
		});
		expect(map.type).toBe("map");
		expect(
			raw.GtRecord.safeParse({
				type: "recipe",
				map: "m",
				in: [null],
				out: [],
				eut: 1,
				ticks: 1,
				special: 0,
				fake: false,
				hidden: false,
			}).success,
		).toBe(true);
	});

	it("list a schema for every collector the builder reads", () => {
		expect(Object.keys(raw.RAW_COLLECTORS).sort()).toEqual(
			[
				"blocks",
				"chisel",
				"cropsnh-crops",
				"forestry-bees",
				"gregtech-overclocks",
				"gregtech-veins",
				"ic2-crops",
				"kubatech-mobs",
				"thaumcraft",
				"crafting",
				"fluid-icons",
				"fluids",
				"gregtech-maps",
				"icons",
				"mods",
				"names",
				"nei-items",
				"nei-pages",
				"nei-recipes",
				"oredict",
				"smelting",
				"structures",
				"tooltips",
			].sort(),
		);
	});
});
