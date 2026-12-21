import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Acknowledgement } from "../src/acknowledged.ts";
import { passed, runGates } from "../src/run.ts";
import { readThresholds, type Thresholds } from "../src/thresholds.ts";
import type { Candidate, GateResult } from "../src/types.ts";
import {
	alteredCopy,
	asBaseline,
	buildCandidate,
	expectPublicSafe,
	FIXTURE_RAW,
	gateOf,
	rawCopy,
	subjectsOf,
	tempDir,
} from "./helpers.ts";

const thresholds = readThresholds();
let fixture: Candidate;

beforeAll(async () => {
	fixture = await buildCandidate(FIXTURE_RAW);
});

/** Runs the gates; every result line is checked for game text on the way. */
function gates(
	candidate: Candidate,
	options: {
		same?: Candidate | null;
		previous?: Candidate | null;
		acknowledged?: Acknowledgement[];
		thresholds?: Thresholds;
	} = {},
): GateResult[] {
	const same = options.same === undefined ? fixture : options.same;
	const previous = options.previous === undefined ? fixture : options.previous;
	const results = runGates({
		candidate,
		same: same === null ? null : asBaseline(same),
		previous:
			previous === null ? null : asBaseline(previous, { release: "2.9.2" }),
		acknowledged: options.acknowledged ?? [],
		thresholds: options.thresholds ?? thresholds,
	});
	expectPublicSafe(results);
	return results;
}

const statuses = (results: readonly GateResult[]) =>
	Object.fromEntries(results.map((r) => [r.gate, r.status]));

const dropLines =
	(file: string, needle: string) => (name: string, lines: string[]) =>
		name === file ? lines.filter((l) => !l.includes(needle)) : lines;

const setStatus =
	(side: "server" | "client", id: string, status: string | null) =>
	(s: string, run: { collectors: { id: string; status: string }[] }) => {
		if (s !== side) return;
		if (status === null)
			run.collectors = run.collectors.filter((c) => c.id !== id);
		else for (const c of run.collectors) if (c.id === id) c.status = status;
	};

describe("the fixture against itself", () => {
	it("passes every gate", () => {
		const results = gates(fixture);
		expect(results.map((r) => r.gate)).toEqual([
			"G1",
			"G2",
			"G3",
			"G4",
			"G7",
			"G8",
		]);
		expect(statuses(results)).toEqual({
			G1: "pass",
			G2: "pass",
			G3: "pass",
			G4: "pass",
			G7: "pass",
			G8: "pass",
		});
		expect(results.every((r) => r.hard && r.failures.length === 0)).toBe(true);
		expect(passed(results)).toBe(true);
	});

	it("judges only the sides in the thresholds, and names the others", () => {
		const g1 = gateOf(gates(fixture), "G1");
		expect(g1.summary).toBe(
			"server: 7 collectors, 7 complete, 0 partial, 0 absent, 0 failed",
		);
		expect(g1.details).toContain("not judged (not in G1 sides): client");
	});

	it("holds G7 to every key when the game and static input equal S's", () => {
		expect(gateOf(gates(fixture), "G7").summary).toContain(
			"every key must stay",
		);
	});

	it("reports name, icon and tooltip coverage as not checked", () => {
		const g3 = gateOf(gates(fixture), "G3");
		expect(
			g3.details.filter((d) => d.includes("coverage: not checked")),
		).toHaveLength(2);
	});
});

describe("missing baselines", () => {
	it("skip G3 and G7 without S, and G4 without P", () => {
		const results = gates(fixture, { same: null, previous: null });
		expect(statuses(results)).toMatchObject({
			G3: "skip",
			G4: "skip",
			G7: "skip",
		});
		expect(gateOf(results, "G7").summary).toContain("(S)");
		expect(passed(results)).toBe(true);
	});

	it("skip G7 when the pack differs from S's", () => {
		const results = runGates({
			candidate: {
				...fixture,
				runKeys: { ...fixture.runKeys, packKey: "pack-2" },
			},
			same: asBaseline(fixture),
			previous: null,
			acknowledged: [],
			thresholds,
		});
		expect(gateOf(results, "G7")).toMatchObject({ status: "skip" });
		expect(gateOf(results, "G7").summary).toContain("packKey");
		expect(gateOf(results, "G3").status).toBe("pass");
	});

	it("skip G7 when user_version differs from S's", () => {
		const results = runGates({
			candidate: fixture,
			same: { ...asBaseline(fixture), userVersion: 0 },
			previous: null,
			acknowledged: [],
			thresholds,
		});
		expect(gateOf(results, "G7").status).toBe("skip");
		expect(gateOf(results, "G7").summary).toContain("user_version");
	});
});

describe("G1 completion", () => {
	it("fails a failed collector", async () => {
		const candidate = await buildCandidate(
			await rawCopy({ run: setStatus("server", "gregtech-maps", "failed") }),
		);
		const results = gates(candidate);
		expect(gateOf(results, "G1").status).toBe("fail");
		expect(subjectsOf(results, "G1")).toEqual(["server/gregtech-maps"]);
		expect(passed(results)).toBe(false);
	});

	it("fails an absent collector whose mod is loaded, and accepts it when the mod is not", async () => {
		const absent = await buildCandidate(
			await rawCopy({ run: setStatus("server", "gregtech-maps", null) }),
		);
		expect(subjectsOf(gates(absent), "G1")).toEqual(["server/gregtech-maps"]);

		const noMod = await buildCandidate(
			await rawCopy({
				run: setStatus("server", "gregtech-maps", null),
				lines: dropLines("server/mods.jsonl", '"id":"gregtech"'),
			}),
		);
		const g1 = gateOf(gates(noMod), "G1");
		expect(g1.status).toBe("pass");
		expect(g1.details).toContain(
			"server/gregtech-maps: absent, gregtech not loaded on server",
		);
	});

	it("fails an absent collector with no mod entry", async () => {
		const candidate = await buildCandidate(
			await rawCopy({ run: setStatus("server", "crafting", null) }),
		);
		const g1 = gateOf(gates(candidate), "G1");
		expect(g1.failures).toEqual([
			{
				subject: "server/crafting",
				detail: "absent; the collector is always required",
			},
		]);
	});

	it("fails a side that wrote no done marker, as one subject", async () => {
		const candidate = await buildCandidate(
			await rawCopy({ remove: ["server/done"] }),
		);
		const g1 = gateOf(gates(candidate, { same: null, previous: null }), "G1");
		expect(g1.failures.map((f) => f.subject)).toEqual(["server"]);
	});

	it("fails a partial collector that is not partial-tolerant", async () => {
		const candidate = await buildCandidate(
			await rawCopy({ run: setStatus("server", "smelting", "partial") }),
		);
		expect(subjectsOf(gates(candidate), "G1")).toEqual(["server/smelting"]);
	});

	it("accepts a partial-tolerant collector only with a truncated category", async () => {
		const client = (partialTolerant: string[]): Thresholds => ({
			...thresholds,
			G1: { ...thresholds.G1, sides: ["client"], partialTolerant },
		});
		// The fixture's client marks nei-recipes partial, and its craftingstation page truncated.
		expect(
			subjectsOf(gates(fixture, { thresholds: client([]) }), "G1"),
		).toEqual(["client/nei-recipes"]);
		const tolerant = gateOf(
			gates(fixture, { thresholds: client(["nei-recipes"]) }),
			"G1",
		);
		expect(tolerant.status).toBe("pass");
		expect(tolerant.details).toContain(
			"client/nei-recipes: partial with 8 rows, 1 nei categories truncated",
		);

		const untruncated = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "client/nei-pages.jsonl"
						? lines.map((l) =>
								l.replace('"truncated":true', '"truncated":false'),
							)
						: lines,
			}),
		);
		expect(
			gateOf(gates(untruncated, { thresholds: client(["nei-recipes"]) }), "G1")
				.failures,
		).toEqual([
			{
				subject: "client/nei-recipes",
				detail: "partial with 8 rows, but no nei category is marked truncated",
			},
		]);
	});
});

describe("G2 integrity", () => {
	it("fails any invalid row of a registry collector", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "server/fluids.jsonl" ? [...lines, '{"name":1}'] : lines,
			}),
		);
		const g2 = gateOf(gates(candidate), "G2");
		expect(g2.failures).toEqual([
			{
				subject: "invalid-rows:server/fluids",
				detail: "1 rows failed their schema; a registry collector allows none",
			},
		]);
	});

	it("allows NEI collectors invalid rows up to their share of the collector's rows", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "client/nei-recipes.jsonl" ? [...lines, "{"] : lines,
			}),
		);
		// 1 of the 8 rows the collector reported: 12.5%.
		expect(subjectsOf(gates(candidate), "G2")).toEqual([
			"invalid-rows:client/nei-recipes",
		]);
		const lenient = gateOf(
			gates(candidate, {
				thresholds: {
					...thresholds,
					G2: { ...thresholds.G2, neiInvalidRatio: 0.2 },
				},
			}),
			"G2",
		);
		expect(lenient.status).toBe("pass");
		expect(lenient.details).toContain(
			"invalid-rows:client/nei-recipes: 1 of 8 rows failed their schema (12.50%), at most 20.00% allowed",
		);
	});

	it("fails slots that reference fluid-display items, directly or as a choice member", async () => {
		const recipe = (input: object, count: number) =>
			JSON.stringify({
				type: "recipe",
				map: "gt.recipe.assembler",
				in: [{ i: input }],
				out: [{ i: { r: "minecraft:torch", m: 0, n: count } }],
				eut: 8,
				ticks: 40,
				special: 0,
				fake: false,
				hidden: false,
			});
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "server/gregtech-maps.jsonl"
						? [
								...lines,
								recipe(
									{ r: "NotEnoughItems:neiFluidDisplay", m: 137, n: 1 },
									2,
								),
								recipe(
									{
										any: [
											{ r: "gregtech:gt.GregTech_FluidDisplay", m: 5, n: 1 },
											{ r: "minecraft:bucket", m: 0, n: 1 },
										],
										n: 1,
									},
									3,
								),
							]
						: lines,
			}),
		);
		const g2 = gateOf(gates(candidate), "G2");
		expect(g2.failures).toEqual([
			{
				subject: "fluid-display",
				detail:
					"1 slot references in 1 recipes to NotEnoughItems:neiFluidDisplay; 1 slot references in 1 recipes to gregtech:gt.GregTech_FluidDisplay",
			},
		]);
	});

	it("fails key collisions and integrity problems the build reported", () => {
		const report = {
			...fixture.report,
			collisions: {
				recipes: ["0123456789abcdef"],
				categories: ["nei:a: a and b"],
			},
			integrity: [
				'foreign key: {"table":"slots","rowid":1,"parent":"subjects","fkid":0}',
			],
		};
		const subjects = subjectsOf(gates({ ...fixture, report }), "G2");
		expect(subjects).toEqual([
			"integrity",
			"recipe-collisions",
			"category-collisions",
		]);
	});

	it("fails a file without the dataset's application_id or this schema's user_version", async () => {
		const altered = await alteredCopy(
			fixture,
			"PRAGMA application_id = 0; PRAGMA user_version = 99;",
		);
		const results = gates(altered);
		expect(subjectsOf(results, "G2")).toEqual([
			"application-id",
			"user-version",
		]);
		expect(gateOf(results, "G2").failures[1]?.detail).toBe(
			"user_version is 99, expected 1; the candidate is described as user_version 1, the file has 99",
		);
		expect(subjectsOf(results, "G8")).toEqual([
			"application-id",
			"user-version",
		]);
	});
});

describe("G3 same-release regression", () => {
	it("fails a missing category and lost items", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: dropLines(
					"server/gregtech-maps.jsonl",
					'"map":"gt.recipe.centrifuge"',
				),
			}),
		);
		const g3 = gateOf(gates(candidate, { previous: null }), "G3");
		expect(g3.status).toBe("fail");
		expect(g3.failures).toEqual([
			{
				subject: "gt:gt.recipe.centrifuge",
				detail: "missing; S has 1 recipes",
			},
			{
				subject: "items",
				detail: "25 items, 89.29% of S's 28; at least 99.90% needed",
			},
		]);
	});

	it("fails a category below its share of S's recipes", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: dropLines("server/crafting.jsonl", "minecraft:torch"),
			}),
		);
		expect(gateOf(gates(candidate), "G3").failures[0]).toEqual({
			subject: "minecraft:crafting",
			detail: "2 recipes, 66.67% of S's 3; at least 99.50% needed",
		});
	});

	it("judges the rolling daily release with the G4 thresholds", async () => {
		const noFusion = await buildCandidate(
			await rawCopy({
				lines: dropLines(
					"server/gregtech-maps.jsonl",
					'"map":"gt.recipe.fusionreactor"',
				),
			}),
		);
		expect(subjectsOf(gates(noFusion), "G3")).toEqual([
			"gt:gt.recipe.fusionreactor",
		]);
		const daily = gateOf(
			gates({ ...noFusion, release: "daily" }, { previous: null }),
			"G3",
		);
		expect(daily.status).toBe("pass");
		expect(daily.details).toContain(
			"missing-categories: 1 of S's 11 categories missing, at most 5 allowed: gt:gt.recipe.fusionreactor",
		);
	});
});

describe("G4 neighbour sanity", () => {
	it("fails a total recipe count outside ±15% of P's", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: dropLines(
					"server/gregtech-maps.jsonl",
					'"map":"gt.recipe.assembler"',
				),
			}),
		);
		const g4 = gateOf(gates(candidate, { same: null }), "G4");
		expect(g4.failures[0]).toEqual({
			subject: "recipes",
			detail: "12 recipes, -29.41% against P's 17; at most 15.00% either way",
		});
	});

	it("fails more than five of P's categories missing", async () => {
		const gone = [
			"gt.recipe.centrifuge",
			"gt.recipe.fusionreactor",
			"gt.recipe.dieselgeneratorfuels",
			"gt.recipe.orphanmap",
		];
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) => {
					if (
						file === "server/smelting.jsonl" ||
						file === "server/crafting.jsonl"
					)
						return [];
					if (file !== "server/gregtech-maps.jsonl") return lines;
					return lines.filter(
						(l) => !gone.some((m) => l.includes(`"map":"${m}"`)),
					);
				},
			}),
		);
		const g4 = gateOf(gates(candidate, { same: null }), "G4");
		expect(g4.failures.map((f) => f.subject)).toContain("missing-categories");
		expect(
			g4.failures.find((f) => f.subject === "missing-categories")?.detail,
		).toMatch(/^6 of P's 11 categories missing, at most 5 allowed: /);
	});

	it("fails an item count outside ±10% of P's", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: dropLines(
					"server/gregtech-maps.jsonl",
					'"map":"gt.recipe.centrifuge"',
				),
			}),
		);
		const g4 = gateOf(gates(candidate, { same: null }), "G4");
		expect(g4.failures).toEqual([
			{
				subject: "items",
				detail: "25 items, -10.71% against P's 28; at most 10.00% either way",
			},
		]);
		expect(g4.details).toContain(
			"missing-categories: 1 of P's 11 categories missing, at most 5 allowed: gt:gt.recipe.centrifuge",
		);
	});
});

describe("G7 key stability", () => {
	/** The fixture plus `count` smelting recipes, so one category has enough keys to measure 99.5%. */
	const withSmelting = async (count: number) =>
		rawCopy({
			lines: (file, lines) =>
				file === "server/smelting.jsonl"
					? [
							...lines,
							...Array.from({ length: count }, (_, i) =>
								JSON.stringify({
									in: { r: "minecraft:stone", m: i, n: 1 },
									out: { r: "minecraft:cobblestone", m: 0, n: 1 },
								}),
							),
						]
					: lines,
		});
	let full: Candidate;
	beforeAll(async () => {
		full = await buildCandidate(await withSmelting(400));
	});
	const g7 = (candidate: Candidate) =>
		gateOf(
			runGates({
				candidate,
				same: asBaseline(full),
				previous: null,
				acknowledged: [],
				thresholds,
			}),
			"G7",
		);

	it("tolerates one lost key in 401 on a re-export, and reports it", async () => {
		const candidate = await buildCandidate(await withSmelting(399), {
			gameKey: "game-2",
		});
		const result = g7(candidate);
		expect(result.status).toBe("pass");
		expect(result.summary).toContain(
			"at least 99.50% of each category's keys must stay",
		);
		expect(result.details).toEqual([
			"minecraft:smelting: 1 keys lost, 0 added",
		]);
	});

	it("allows no lost key when the game and static input equal S's", async () => {
		const candidate = await buildCandidate(await withSmelting(399));
		expect(g7(candidate).failures).toEqual([
			{
				subject: "minecraft:smelting",
				detail:
					"400 of S's 401 keys present (99.75%), 1 lost, 0 added; at least 100.00% needed",
			},
		]);
	});

	it("fails 1% of a category's keys lost on a re-export", async () => {
		const candidate = await buildCandidate(await withSmelting(396), {
			gameKey: "game-2",
		});
		const result = g7(candidate);
		expect(result.status).toBe("fail");
		expect(result.failures.map((f) => f.subject)).toEqual([
			"minecraft:smelting",
		]);
	});

	it("reports added keys and never fails them", async () => {
		const fewer = await buildCandidate(await withSmelting(396));
		const result = gateOf(
			runGates({
				candidate: full,
				same: asBaseline(fewer),
				previous: null,
				acknowledged: [],
				thresholds,
			}),
			"G7",
		);
		expect(result.status).toBe("pass");
		expect(result.details).toEqual([
			"minecraft:smelting: 0 keys lost, 4 added",
		]);
	});
});

describe("G8 consumer compatibility", () => {
	it("fails a missing view and a missing search index", async () => {
		const altered = await alteredCopy(
			fixture,
			"DROP VIEW item_view; DROP TABLE search;",
		);
		const results = gates(altered);
		expect(subjectsOf(results, "G8")).toEqual(["item_view", "search"]);
		expect(gateOf(results, "G8").failures[0]?.detail).toContain(
			"no such table: item_view",
		);
		expect(gateOf(results, "G2").status).toBe("pass");
	});

	it("fails G1, G2 and G8 on a file that is not a database, or no file", async () => {
		const dir = await tempDir("garbage");
		const garbage = join(dir, "data.sqlite");
		await writeFile(
			garbage,
			"not a database, just some bytes long enough".repeat(20),
		);
		for (const dbPath of [garbage, join(dir, "missing.sqlite")]) {
			const results = gates(
				{ ...fixture, dbPath },
				{ same: null, previous: null },
			);
			for (const gate of ["G1", "G2", "G8"] as const)
				expect(subjectsOf(results, gate)).toEqual(["open"]);
			expect(passed(results)).toBe(false);
		}
	});
});

describe("acknowledgements", () => {
	// Another pack, so G7 skips and G3 alone fails.
	let candidate: Candidate;
	beforeAll(async () => {
		candidate = await buildCandidate(
			await rawCopy({
				lines: dropLines(
					"server/gregtech-maps.jsonl",
					'"map":"gt.recipe.centrifuge"',
				),
			}),
			{ packKey: "pack-2" },
		);
	});
	const ack = (
		subject: string,
		extra: Partial<Acknowledgement> = {},
	): Acknowledgement => ({
		release: "2.9.3",
		gate: "G3",
		subject,
		reason: "the map was removed upstream",
		...extra,
	});

	it("turn every acknowledged failure of a gate into an acknowledged gate", () => {
		const results = gates(candidate, {
			previous: null,
			acknowledged: [ack("gt:gt.recipe.centrifuge"), ack("items")],
		});
		const g3 = gateOf(results, "G3");
		expect(g3.status).toBe("acknowledged");
		expect(g3.details.slice(0, 2)).toEqual([
			"acknowledged gt:gt.recipe.centrifuge: missing; S has 1 recipes",
			"acknowledged items: 25 items, 89.29% of S's 28; at least 99.90% needed",
		]);
		expect(g3.failures).toHaveLength(2);
		expect(passed(results)).toBe(true);
	});

	it("leave the gate failing while any failure is unacknowledged", () => {
		const g3 = gateOf(
			gates(candidate, {
				previous: null,
				acknowledged: [ack("items")],
			}),
			"G3",
		);
		expect(g3.status).toBe("fail");
		expect(g3.details[0]).toBe(
			"fail gt:gt.recipe.centrifuge: missing; S has 1 recipes",
		);
		expect(g3.summary).toMatch(/; 1 failing, 1 acknowledged$/);
	});

	it("apply only to their release, gate and build", () => {
		const both = (extra: Partial<Acknowledgement>) => [
			ack("gt:gt.recipe.centrifuge", extra),
			ack("items", extra),
		];
		const status = (acknowledged: Acknowledgement[]) =>
			gateOf(gates(candidate, { previous: null, acknowledged }), "G3").status;
		expect(status(both({ release: "2.9.2" }))).toBe("fail");
		expect(status(both({ gate: "G4" }))).toBe("fail");
		expect(status(both({ untilBuildKey: "another-build" }))).toBe("fail");
		expect(status(both({ untilBuildKey: candidate.runKeys.buildKey }))).toBe(
			"acknowledged",
		);
	});
});
