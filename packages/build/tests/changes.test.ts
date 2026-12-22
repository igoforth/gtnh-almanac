import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { naturalKey } from "@gtnh-almanac/schema";
import { describe, expect, it } from "vitest";
import { buildRelease } from "../src/build.ts";
import {
	type BuildKeys,
	computeChanges,
	parseKeys,
	readKeys,
	serializeKeys,
	writeChanges,
} from "../src/keys.ts";
import { copyFixture, FIXTURE_RAW, tempDir } from "./helpers.ts";

const keys = (
	recipes: [string, string, string][],
	items: string[] = [],
): BuildKeys => ({
	recipes: recipes.map(([key, category, family]) => ({
		key,
		category,
		family,
	})),
	items,
});

describe("changes between releases", () => {
	it("pairs a removed and an added recipe of one unique family as changed", () => {
		const previous = keys(
			[
				["a1", "cat", "fa"],
				["b1", "cat", "fb"],
				["c1", "cat", "fc"],
				["d1", "cat", "fd"],
				["d2", "cat", "fd"],
			],
			["x@0", "y@0"],
		);
		const current = keys(
			[
				["a2", "cat", "fa"],
				["b1", "cat", "fb"],
				["d3", "cat", "fd"],
				["e1", "cat", "fe"],
			],
			["y@0", "z@0"],
		);
		expect(computeChanges(previous, current)).toEqual({
			recipes: [
				{ change: "added", category: "cat", key: "d3", previousKey: null },
				{ change: "added", category: "cat", key: "e1", previousKey: null },
				{ change: "changed", category: "cat", key: "a2", previousKey: "a1" },
				{ change: "removed", category: "cat", key: null, previousKey: "c1" },
				{ change: "removed", category: "cat", key: null, previousKey: "d1" },
				{ change: "removed", category: "cat", key: null, previousKey: "d2" },
			],
			items: [
				{ change: "removed", item: "x@0" },
				{ change: "added", item: "z@0" },
			],
		});
	});

	it("round-trips the keys file", () => {
		const k = keys(
			[
				["b", "c", "f"],
				["a", "c", "g"],
			],
			["i@1", "h@0"],
		);
		const parsed = parseKeys(serializeKeys(k));
		expect(parsed.recipes.map((r) => r.key)).toEqual(["a", "b"]);
		expect(parsed.items).toEqual(["h@0", "i@1"]);
	});

	it("reports a changed drop chance under one game name as changed, key kept", async () => {
		const before = await tempDir("before");
		await buildRelease({ rawDir: FIXTURE_RAW, outDir: before });
		const edited = await copyFixture((file, lines) =>
			file === "server/kubatech-mobs.jsonl"
				? lines.map((l) => l.replace('"chance":833', '"chance":900'))
				: lines,
		);
		const after = await tempDir("after");
		await buildRelease({ rawDir: edited, outDir: after });
		const key = naturalKey("kubatech:mobs", "Zombie");
		expect(
			computeChanges(
				await readKeys(join(before, "keys.jsonl.zst")),
				await readKeys(join(after, "keys.jsonl.zst")),
			).recipes,
		).toEqual([
			{ change: "changed", category: "kubatech:mobs", key, previousKey: key },
		]);
	});

	it("reports a ticks change between two builds as changed, and writes changes.sqlite", async () => {
		const before = await tempDir("before");
		await buildRelease({ rawDir: FIXTURE_RAW, outDir: before });
		const edited = await copyFixture((file, lines) =>
			file === "server/gregtech-maps.jsonl"
				? lines.map((l) =>
						l.replace('"eut":4096,"ticks":32', '"eut":4096,"ticks":64'),
					)
				: lines,
		);
		const after = await tempDir("after");
		await buildRelease({ rawDir: edited, outDir: after });
		const changes = computeChanges(
			await readKeys(join(before, "keys.jsonl.zst")),
			await readKeys(join(after, "keys.jsonl.zst")),
		);
		expect(changes.recipes.map((c) => [c.change, c.category])).toEqual([
			["changed", "gt:gt.recipe.fusionreactor"],
		]);
		expect(changes.items).toEqual([]);

		const path = join(after, "changes.sqlite");
		await writeChanges(
			path,
			new Map([
				["release", "2.9.3"],
				["previous_release", "2.9.2"],
			]),
			changes,
		);
		const db = new DatabaseSync(path, { readOnly: true });
		expect({
			...db.prepare("SELECT change, category FROM recipe_changes").get(),
		}).toEqual({ change: "changed", category: "gt:gt.recipe.fusionreactor" });
		expect({ ...db.prepare("PRAGMA application_id").get() }).toEqual({
			application_id: 1196707400,
		});
		db.close();
	});
});
