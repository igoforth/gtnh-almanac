import { describe, expect, it } from "vitest";
import { canonicalJson } from "../src/canonical.ts";
import { neiCategoryKeys } from "../src/identity/category.ts";
import {
	comparisonKey,
	type RecipeComparison,
} from "../src/identity/compare.ts";
import {
	familyKey,
	type RecipeContent,
	recipeContent,
	recipeKey,
} from "../src/identity/recipe.ts";
import {
	choiceKey,
	choiceMemberRef,
	FLUID_DISPLAY_REGISTRIES,
	itemKey,
	stackKey,
	subjectRef,
} from "../src/identity/subjects.ts";
import { canonicalNbt, NbtCompound } from "../src/nbt.ts";

// Golden values: changing any of them changes every key in every release (DESIGN §5.6). The hashes were
// cross-checked with `printf '%s' <canonical text> | sha256sum` when they were pinned.

describe("canonical JSON", () => {
	it("sorts keys at every depth and drops whitespace", () => {
		expect(canonicalJson({ b: [1, { d: null, c: "x" }], a: true })).toBe(
			'{"a":true,"b":[1,{"c":"x","d":null}]}',
		);
	});

	it("refuses numbers that have more than one spelling", () => {
		expect(() => canonicalJson(1.5)).toThrow(RangeError);
		expect(() => canonicalJson(2 ** 53)).toThrow(RangeError);
	});
});

describe("canonical NBT", () => {
	it("sorts compound keys, lowercases hex and keeps list order", () => {
		const nbt = {
			z: { i: 1 },
			a: { c: { y: { f: "3FC00000" }, b: { list: [{ str: "x" }, { b: 1 }] } } },
		};
		expect(canonicalNbt(nbt)).toBe(
			'{"a":{"c":{"b":{"list":[{"str":"x"},{"b":1}]},"y":{"f":"3fc00000"}}},"z":{"i":1}}',
		);
	});

	it("validates typed values", () => {
		expect(
			NbtCompound.safeParse({ x: { l: "-9223372036854775808" } }).success,
		).toBe(true);
		expect(NbtCompound.safeParse({ x: { b: 128 } }).success).toBe(false);
		expect(NbtCompound.safeParse({ x: { f: 1.5 } }).success).toBe(false);
		expect(NbtCompound.safeParse({ x: { i: 1, s: 1 } }).success).toBe(false);
		expect(
			NbtCompound.safeParse({ x: { list: [{ c: { y: { ba: "AAE=" } } }] } })
				.success,
		).toBe(true);
	});
});

describe("subject keys", () => {
	it("item: registry name exactly, then @meta", () => {
		expect(itemKey("gregtech:gt.metaitem.01", 11305)).toBe(
			"gregtech:gt.metaitem.01@11305",
		);
		expect(subjectRef("item", "minecraft:stick@0")).toBe(
			"item:minecraft:stick@0",
		);
	});

	it("stack: item key, then # and h16 of the canonical NBT", () => {
		const nbt = canonicalNbt({ charge: { d: "40C3880000000000" } });
		expect(stackKey(itemKey("IC2:itemBatRE", 26), nbt)).toBe(
			"IC2:itemBatRE@26#c290391234fd9207",
		);
	});

	it("choice members carry their own amount only when it differs from the slot's", () => {
		expect(choiceMemberRef("fluid:molten.tin", null)).toBe("fluid:molten.tin");
		expect(choiceMemberRef("fluid:molten.lead", 288)).toBe(
			"fluid:molten.lead*288",
		);
		expect(
			choiceKey([
				choiceMemberRef("fluid:molten.tin", null),
				choiceMemberRef("fluid:molten.lead", 288),
			]),
		).not.toBe(choiceKey(["fluid:molten.tin", "fluid:molten.lead"]));
	});

	it("choice: h16 of the sorted member refs, whatever their order", () => {
		expect(choiceKey(["item:minecraft:wool@14", "item:minecraft:wool@0"])).toBe(
			"86f4d551f5470af5",
		);
		expect(choiceKey(["item:minecraft:wool@0", "item:minecraft:wool@14"])).toBe(
			"86f4d551f5470af5",
		);
	});
});

describe("recipe keys", () => {
	const recipe: RecipeContent = {
		category: "gt:gt.recipe.assembler",
		width: null,
		height: null,
		eut: 30,
		ticks: 200,
		special: 0,
		extra: null,
		slots: [
			{
				side: "out",
				slot: 0,
				kind: "item",
				key: "gregtech:gt.metaitem.01@32500",
				amount: 1,
				consumed: true,
				chance: null,
			},
			{
				side: "in",
				slot: 1,
				kind: "item",
				key: "gregtech:gt.integrated_circuit@1",
				amount: 1,
				consumed: false,
				chance: null,
			},
			{
				side: "in",
				slot: 0,
				kind: "ore",
				key: "plateIron",
				amount: 4,
				consumed: true,
				chance: null,
			},
		],
	};

	it("hashes the canonical content with slots in stored order (in, out, other; then slot)", () => {
		expect(recipeContent(recipe)).toBe(
			'["recipe","gt:gt.recipe.assembler",null,null,30,200,0,null,[["in",0,"ore","plateIron",4,1,null],["in",1,"item","gregtech:gt.integrated_circuit@1",1,0,null],["out",0,"item","gregtech:gt.metaitem.01@32500",1,1,null]]]',
		);
		expect(recipeKey(recipe)).toBe("1243d30e27d69e77");
	});

	it("changes with ticks, EU/t and extra; not with attributes", () => {
		expect(recipeKey({ ...recipe, ticks: 100 })).not.toBe(recipeKey(recipe));
		expect(recipeKey({ ...recipe, eut: 31 })).not.toBe(recipeKey(recipe));
		expect(recipeKey({ ...recipe, extra: { fusionStartupEu: 1 } })).not.toBe(
			recipeKey(recipe),
		);
	});

	it("family: category plus sorted output and input refs, amounts excluded", () => {
		expect(familyKey(recipe.category, recipe.slots)).toBe("67d8db6d1b664b1b");
		const more = recipe.slots.map((s) => ({ ...s, amount: s.amount * 2 }));
		expect(familyKey(recipe.category, more)).toBe("67d8db6d1b664b1b");
	});
});

describe("NEI category keys", () => {
	it("uses NEI's recipe id with the handler class, else class/overlay, and separates equal pages by their English name", () => {
		expect(
			neiCategoryKeys([
				{
					handlerId: "crafting",
					handlerClass: "x.ShapedRecipeHandler",
					overlay: "crafting",
					name: "Shaped Crafting",
				},
				{
					handlerId: "crafting",
					handlerClass: "y.ShapedRecipeHandler",
					overlay: "crafting",
					name: "Shaped Crafting",
				},
				{
					handlerId: "x.LoneHandler",
					handlerClass: "x.LoneHandler",
					name: "Lone",
				},
				{
					handlerId: "metalformer",
					handlerClass: "z.MetalFormer",
					overlay: "metalformer",
					name: "Metal Former",
				},
				{
					handlerId: "metalformer",
					handlerClass: "z.MetalFormer",
					overlay: "metalformer",
					name: "Metal Former Too",
				},
				{ handlerClass: "x.FuelRecipeHandler", overlay: "fuel", name: "Fuel" },
				{ handlerClass: "x.NoOverlay", name: "Plain" },
			]),
		).toEqual([
			"nei:crafting/x.ShapedRecipeHandler",
			"nei:crafting/y.ShapedRecipeHandler",
			"nei:x.LoneHandler",
			"nei:metalformer/z.MetalFormer/metal-former",
			"nei:metalformer/z.MetalFormer/metal-former-too",
			"nei:x.FuelRecipeHandler/fuel",
			"nei:x.NoOverlay",
		]);
	});
});

describe("comparison keys (gate G5)", () => {
	const recipe: RecipeComparison = {
		map: "gt.recipe.assembler",
		ins: [
			{
				refs: ["item:IC2:itemPlates@4", "item:gregtech:gt.metaitem.01@17032"],
				amount: 4,
			},
			{ refs: ["fluid:molten.steel"], amount: 144 },
		],
		outs: [{ refs: ["item:gregtech:gt.metaitem.01@32500"], amount: 1 }],
		eut: 30,
		ticks: 200,
	};

	it("hashes the map, both sides as sorted [refs, amount] entries, EU/t and ticks", () => {
		// printf '%s' '["cmp","gt.recipe.assembler",[[["fluid:molten.steel"],144],[["item:IC2:itemPlates@4","item:gregtech:gt.metaitem.01@17032"],4]],[[["item:gregtech:gt.metaitem.01@32500"],1]],30,200]' | sha256sum
		expect(comparisonKey(recipe)).toBe("8a15137bde5961bb");
	});

	it("ignores slot and member order, and repeated members", () => {
		expect(
			comparisonKey({
				...recipe,
				ins: [
					{ refs: ["fluid:molten.steel"], amount: 144 },
					{
						refs: [
							"item:gregtech:gt.metaitem.01@17032",
							"item:IC2:itemPlates@4",
							"item:IC2:itemPlates@4",
						],
						amount: 4,
					},
				],
			}),
		).toBe("8a15137bde5961bb");
	});

	it("compares a set of one as its member", () => {
		const single = (refs: string[]) =>
			comparisonKey({ ...recipe, ins: [{ refs, amount: 1 }] });
		expect(single(["item:minecraft:iron_ingot@0"])).toBe(
			single(["item:minecraft:iron_ingot@0", "item:minecraft:iron_ingot@0"]),
		);
	});

	it("changes with the map, amounts, EU/t and ticks", () => {
		const key = comparisonKey(recipe);
		expect(comparisonKey({ ...recipe, map: "gt.recipe.mixer" })).not.toBe(key);
		expect(comparisonKey({ ...recipe, eut: 31 })).not.toBe(key);
		expect(comparisonKey({ ...recipe, ticks: null })).not.toBe(key);
		expect(
			comparisonKey({
				...recipe,
				outs: [{ refs: ["item:gregtech:gt.metaitem.01@32500"], amount: 2 }],
			}),
		).not.toBe(key);
	});
});

describe("fluid display registries", () => {
	it("list NEI's and GT's fluid display items", () => {
		expect([...FLUID_DISPLAY_REGISTRIES].sort()).toEqual([
			"NotEnoughItems:neiFluidDisplay",
			"gregtech:gt.GregTech_FluidDisplay",
		]);
	});
});
