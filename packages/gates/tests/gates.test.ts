import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
			"G5",
			"G7",
			"G8",
		]);
		expect(statuses(results)).toEqual({
			G1: "pass",
			G2: "pass",
			G3: "pass",
			G4: "pass",
			G5: "pass",
			G7: "pass",
			G8: "pass",
		});
		expect(results.every((r) => r.hard && r.failures.length === 0)).toBe(true);
		expect(passed(results)).toBe(true);
	});

	it("judges the client side because it ran, though only the server is required", () => {
		const g1 = gateOf(gates(fixture), "G1");
		expect(g1.summary).toBe(
			"server: 14 collectors, 14 complete, 0 partial, 0 absent, 0 failed; client: 10 collectors, 9 complete, 1 partial, 0 absent, 0 failed; static: 3 collectors, 3 complete, 0 partial, 0 absent, 0 failed",
		);
		// The fixture's client marks nei-recipes partial, and its craftingstation page truncated.
		expect(g1.details).toContain(
			"client/nei-recipes: partial with 13 rows, 1 nei categories truncated",
		);
	});

	it("holds G7 to every key when the game and static input equal S's", () => {
		expect(gateOf(gates(fixture), "G7").summary).toContain(
			"every key must stay",
		);
	});

	it("reports name, icon and tooltip coverage against S", () => {
		expect(gateOf(gates(fixture), "G3").details).toEqual([
			"name-coverage: 14.29% (5 of 35), S 14.29% (5 of 35)",
			"icon-coverage: 15.38% (6 of 39), S 15.38% (6 of 39)",
			"tooltip-coverage: 5.71% (2 of 35), S 5.71% (2 of 35)",
		]);
	});

	it("opens images.sqlite as a consumer would", () => {
		expect(gateOf(gates(fixture), "G8").summary).toMatch(
			/; images\.sqlite: 1 of 1 queries ran$/,
		);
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
			G1: { ...thresholds.G1, partialTolerant },
		});
		expect(
			subjectsOf(gates(fixture, { thresholds: client([]) }), "G1"),
		).toEqual(["client/nei-recipes"]);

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
				detail: "partial with 13 rows, but no nei category is marked truncated",
			},
		]);
	});

	it("judges a side that ran but did not finish, required or not", async () => {
		const candidate = await buildCandidate(
			await rawCopy({ remove: ["client/done"] }),
		);
		expect(gateOf(gates(candidate), "G1").failures).toEqual([
			{
				subject: "client",
				detail: "the side wrote a run.json but no done marker",
			},
		]);
	});

	it("fails a side whose run.json says failed, even when its collectors say complete", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				run: (side, run) => {
					if (side === "client") run.status = "failed";
				},
			}),
		);
		expect(subjectsOf(gates(candidate), "G1")).toEqual(["client"]);
	});

	it("passes a server-only export only while the client is not required", async () => {
		const serverOnly = await buildCandidate(
			await rawCopy({ remove: ["client"] }),
		);
		const g1 = gateOf(
			gates(serverOnly, {
				same: null,
				previous: null,
				thresholds: {
					...thresholds,
					G1: { ...thresholds.G1, sides: ["server"] },
				},
			}),
			"G1",
		);
		expect(g1.status).toBe("pass");
		expect(g1.details).toContain(
			"not judged (did not run, not required in G1 sides): client, static",
		);
		const required = gateOf(
			gates(serverOnly, {
				same: null,
				previous: null,
				thresholds: {
					...thresholds,
					G1: { ...thresholds.G1, sides: ["server", "client"] },
				},
			}),
			"G1",
		);
		expect(required.failures).toEqual([
			{ subject: "client", detail: "the side did not run" },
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
		// 1 of the 13 rows the collector reported: 7.69%.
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
			"invalid-rows:client/nei-recipes: 1 of 13 rows failed their schema (7.69%), at most 20.00% allowed",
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

	it("fails a file without the dataset's application_id or the user_version it was built with", async () => {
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
			"user_version is 99, the candidate is described as 1",
		);
		expect(subjectsOf(results, "G8")).toEqual([
			"application-id",
			"user-version",
		]);
	});

	it("judges a build by the user_version it recorded, and fails one this code does not know", async () => {
		const newer = await alteredCopy(fixture, "PRAGMA user_version = 2;");
		const { imagesPath: _images, ...data } = newer;
		const results = gates({ ...data, userVersion: 2 });
		expect(gateOf(results, "G8").status).toBe("pass");
		expect(gateOf(results, "G2").failures).toEqual([
			{
				subject: "user-version",
				detail:
					"the candidate is described as user_version 2, which this schema (1) does not know",
			},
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
				detail: "34 items, 97.14% of S's 35; at least 99.90% needed",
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
			"missing-categories: 1 of S's 18 categories missing, at most 5 allowed: gt:gt.recipe.fusionreactor",
		);
	});
});

describe("G3 coverage", () => {
	it("fails names, icons and tooltips that fall below S's coverage", async () => {
		const bare = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					[
						"client/names.en_US.jsonl",
						"client/icons.jsonl",
						"client/fluid-icons.jsonl",
						"client/tooltips.en_US.jsonl",
					].includes(file)
						? []
						: lines,
			}),
		);
		const g3 = gateOf(gates(bare, { previous: null }), "G3");
		expect(g3.failures).toEqual([
			{
				subject: "name-coverage",
				detail:
					"0.00% (0 of 35), S 14.29% (5 of 35); at most 0.10 pp below S allowed",
			},
			{
				subject: "icon-coverage",
				detail:
					"0.00% (0 of 39), S 15.38% (6 of 39); at most 0.50 pp below S allowed",
			},
			{
				subject: "tooltip-coverage",
				detail:
					"0.00% (0 of 35), S 5.71% (2 of 35); at most 1.00 pp below S allowed",
			},
		]);
	});

	it("allows a drop within the threshold", async () => {
		// One tooltip fewer: 1 of 35 against S's 2 of 35, a drop of 2.86 pp.
		const fewer = await buildCandidate(
			await rawCopy({
				lines: dropLines("client/tooltips.en_US.jsonl", "gt.blockmachines"),
			}),
		);
		const lenient = {
			...thresholds,
			G3: { ...thresholds.G3, tooltipCoverageDrop: 0.03 },
		};
		expect(subjectsOf(gates(fewer, { previous: null }), "G3")).toEqual([
			"tooltip-coverage",
		]);
		expect(
			gateOf(gates(fewer, { previous: null, thresholds: lenient }), "G3")
				.status,
		).toBe("pass");
	});

	it("skips a coverage check while S predates its count", () => {
		const {
			namedItems: _named,
			icons: _icons,
			...counts
		} = fixture.report.counts;
		const old = { ...fixture, report: { ...fixture.report, counts } };
		const g3 = gateOf(
			gates(fixture, { same: old as Candidate, previous: null }),
			"G3",
		);
		expect(g3.status).toBe("pass");
		expect(g3.details).toEqual([
			"name-coverage: not checked; S has no count for it",
			"icon-coverage: not checked; S has no count for it",
			"tooltip-coverage: 5.71% (2 of 35), S 5.71% (2 of 35)",
		]);
	});
});

describe("G5 cross-source", () => {
	it("reports maps whose server and NEI recipes differ, and families by count", () => {
		const g5 = gateOf(gates(fixture), "G5");
		expect(g5).toMatchObject({ status: "pass", hard: true, failures: [] });
		expect(g5.summary).toBe(
			"5 GT maps: 4 match, 1 differ, 0 without NEI recipes; 5 of 8 server comparison keys drawn by NEI (62.50%)",
		);
		expect(g5.details).toEqual([
			"gt:gt.recipe.assembler: 4 server, 2 NEI, 1 in both, 1 hidden on the server, 1 NEI pages",
			"minecraft:crafting: 3 registered, 1 drawn by NEI",
			"minecraft:smelting: 1 registered, 0 drawn by NEI",
		]);
	});

	it("fails a map with server recipes NEI never drew", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "client/nei-recipes.jsonl"
						? lines.filter((l) => !l.startsWith('{"page":7,'))
						: lines,
			}),
		);
		const results = gates(candidate, { same: null, previous: null });
		expect(gateOf(results, "G5").failures).toEqual([
			{
				subject: "gt:gt.recipe.fusionreactor",
				detail:
					"no NEI recipes on its NEI page: 1 server, 0 NEI, 0 in both, 0 hidden on the server, 1 NEI pages",
			},
		]);
		expect(passed(results)).toBe(false);
	});

	it("notes, without failing, a map that no NEI page shows", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "client/nei-pages.jsonl"
						? lines.filter(
								(l) => !l.includes('"gtMap":"gt.recipe.fusionreactor"'),
							)
						: file === "client/nei-recipes.jsonl"
							? lines.filter((l) => !l.startsWith('{"page":7,'))
							: lines,
			}),
		);
		const g5 = gateOf(gates(candidate, { same: null, previous: null }), "G5");
		expect(g5.failures).toEqual([]);
		expect(g5.details.join("\n")).toContain(
			"gt:gt.recipe.fusionreactor: no NEI page shows this map",
		);
	});

	it("does not fail a map whose server recipes are all hidden from NEI", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) => {
					if (file === "client/nei-recipes.jsonl")
						return lines.filter((l) => !l.startsWith('{"page":7,'));
					if (file === "server/gregtech-maps.jsonl")
						return lines.map((l) =>
							l.includes('"map":"gt.recipe.fusionreactor"')
								? l.replace('"hidden":false', '"hidden":true')
								: l,
						);
					return lines;
				},
			}),
		);
		const g5 = gateOf(gates(candidate, { same: null, previous: null }), "G5");
		expect(g5.status).toBe("pass");
		expect(g5.details).toContain(
			"gt:gt.recipe.fusionreactor: 0 server, 0 NEI, 0 in both, 1 hidden on the server, 1 NEI pages",
		);
	});

	it("skips without a client export", async () => {
		const serverOnly = await buildCandidate(
			await rawCopy({ remove: ["client"] }),
		);
		const g5 = gateOf(gates(serverOnly, { same: null, previous: null }), "G5");
		expect(g5.status).toBe("skip");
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
			detail: "19 recipes, -20.83% against P's 24; at most 15.00% either way",
		});
	});

	it("compares recipe totals without the families P was exported without", async () => {
		const later = [
			"thaumcraft",
			"forestry-bees",
			"ic2-crops",
			"cropsnh-crops",
			"kubatech-mobs",
		];
		const older = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					later.some((c) => file === `server/${c}.jsonl`) ? [] : lines,
			}),
		);
		const against = (candidate: Candidate, previous: Candidate) =>
			gateOf(gates(candidate, { same: null, previous }), "G4");
		const complete = await buildCandidate(await rawCopy({}));
		const g4 = against(complete, older);
		expect(g4.failures).toEqual([]);
		expect(g4.details).toContain(
			"recipes: 7 recipes of families P was exported without are not compared",
		);
		expect(against(older, complete).failures.map((f) => f.subject)).toEqual([
			"recipes",
			"missing-categories",
		]);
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
		).toMatch(/^6 of P's 18 categories missing, at most 5 allowed: /);
	});

	it("fails an item count outside ±10% of P's", async () => {
		// Chisel members and blocks are items of their own: 7 of the fixture's 35.
		const candidate = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "server/chisel.jsonl" || file === "client/blocks.jsonl"
						? []
						: lines,
			}),
		);
		const g4 = gateOf(gates(candidate, { same: null }), "G4");
		expect(g4.failures).toEqual([
			{
				subject: "items",
				detail: "28 items, -20.00% against P's 35; at most 10.00% either way",
			},
		]);
	});

	it("notes P's missing categories while there are at most five", async () => {
		const candidate = await buildCandidate(
			await rawCopy({
				lines: dropLines(
					"server/gregtech-maps.jsonl",
					'"map":"gt.recipe.centrifuge"',
				),
			}),
		);
		const g4 = gateOf(gates(candidate, { same: null }), "G4");
		expect(g4.status).toBe("pass");
		expect(g4.details).toContain(
			"missing-categories: 1 of P's 18 categories missing, at most 5 allowed: gt:gt.recipe.centrifuge",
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

	it("only reports a volatile category on a re-export, and still holds it to S's keys on the same input", async () => {
		const volatile = [{ category: "minecraft:smelting", reason: "test" }];
		const judge = (candidate: Candidate) =>
			gateOf(
				runGates({
					candidate,
					same: asBaseline(full),
					previous: null,
					acknowledged: [],
					thresholds: { ...thresholds, G7: { ...thresholds.G7, volatile } },
				}),
				"G7",
			);
		const smelting = await withSmelting(300);
		const reexport = judge(
			await buildCandidate(smelting, { gameKey: "game-2" }),
		);
		expect(reexport.status).toBe("pass");
		expect(reexport.details).toEqual([
			"minecraft:smelting: 100 keys lost, 0 added; volatile, not judged",
		]);
		expect(judge(await buildCandidate(smelting)).status).toBe("fail");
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

	it("opens images.sqlite too: a missing table or file fails", async () => {
		const dir = await tempDir("images");
		const broken = join(dir, "images.sqlite");
		await copyFile(fixture.imagesPath as string, broken);
		const db = new DatabaseSync(broken);
		db.exec("DROP TABLE icons");
		db.close();
		expect(subjectsOf(gates({ ...fixture, imagesPath: broken }), "G8")).toEqual(
			["images/icons"],
		);
		expect(
			subjectsOf(
				gates({ ...fixture, imagesPath: join(dir, "missing.sqlite") }),
				"G8",
			),
		).toEqual(["images/open"]);
	});

	it("fails G2 on integrity problems the build found in images.sqlite", () => {
		const report = {
			...fixture.report,
			images: { ...fixture.report.images, integrity: ["row 3 missing"] },
		};
		expect(subjectsOf(gates({ ...fixture, report }), "G2")).toEqual([
			"images-integrity",
		]);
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
			"acknowledged items: 34 items, 97.14% of S's 35; at least 99.90% needed",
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
