import { describe, expect, it } from "vitest";
import { modOf } from "../src/gates/completion.ts";
import { readThresholds, Thresholds } from "../src/thresholds.ts";

describe("thresholds.json", () => {
	it("parses, requires every side and tolerates partial NEI recipes", () => {
		const t = readThresholds();
		expect(t.G1.sides).toEqual(["server", "client", "static"]);
		expect(t.G1.partialTolerant).toEqual(["nei-recipes"]);
		expect(t.G3).toMatchObject({
			nameCoverageDrop: 0.001,
			iconCoverageDrop: 0.005,
			tooltipCoverageDrop: 0.01,
		});
	});

	it("rejects a ratio above 1, an unknown side and unknown keys", () => {
		const t = readThresholds();
		expect(
			Thresholds.safeParse({ ...t, G3: { ...t.G3, items: 1.5 } }).success,
		).toBe(false);
		expect(
			Thresholds.safeParse({ ...t, G1: { ...t.G1, sides: ["both"] } }).success,
		).toBe(false);
		expect(Thresholds.safeParse({ ...t, G5: {} }).success).toBe(false);
	});
});

describe("modOf", () => {
	const mods = {
		"gregtech-maps": "gregtech",
		"nei-*": "NotEnoughItems",
		"nei-gt-*": "gregtech",
	};

	it("takes an exact key first, then the longest matching prefix", () => {
		expect(modOf("gregtech-maps", mods)).toBe("gregtech");
		expect(modOf("nei-items", mods)).toBe("NotEnoughItems");
		expect(modOf("nei-gt-pages", mods)).toBe("gregtech");
	});

	it("has no mod for a collector without an entry", () => {
		expect(modOf("crafting", mods)).toBeUndefined();
		expect(modOf("constructor", mods)).toBeUndefined();
	});
});
