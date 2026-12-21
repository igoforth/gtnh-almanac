import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256Hex } from "@gtnh-almanac/schema";
import { describe, expect, it } from "vitest";
import {
	type Acknowledgement,
	acknowledgementsFor,
	acknowledgementsHash,
	readAcknowledged,
} from "../src/acknowledged.ts";
import { passed, runGates } from "../src/run.ts";
import { readThresholds } from "../src/thresholds.ts";
import type { GateResult } from "../src/types.ts";
import {
	asBaseline,
	buildCandidate,
	FIXTURE_RAW,
	rawCopy,
	tempDir,
} from "./helpers.ts";

const CATALOG = join(import.meta.dirname, "..", "..", "..", "catalog");

const entry = (
	release: string,
	subject: string,
	extra: Partial<Acknowledgement> = {},
): Acknowledgement => ({
	release,
	gate: "G3",
	subject,
	reason: "reviewed",
	...extra,
});

describe("readAcknowledged", () => {
	it("reads the committed catalog file", async () => {
		expect(Array.isArray(await readAcknowledged(CATALOG))).toBe(true);
	});

	it("reads and validates entries", async () => {
		const dir = await tempDir("acks");
		const acks = [
			entry("2.9.3", "items"),
			entry("2.9.3", "gt:gt.recipe.centrifuge", { untilBuildKey: "abc" }),
		];
		await writeFile(join(dir, "acknowledged.json"), JSON.stringify(acks));
		expect(await readAcknowledged(dir)).toEqual(acks);
	});

	it("holds no entries when the file is missing", async () => {
		expect(await readAcknowledged(await tempDir("no-acks"))).toEqual([]);
	});

	it("rejects an entry without a reason, with an unknown gate or with unknown keys", async () => {
		for (const bad of [
			{ ...entry("2.9.3", "items"), reason: "" },
			{ ...entry("2.9.3", "items"), gate: "G6" },
			{ ...entry("2.9.3", "items"), until: "abc" },
		]) {
			const dir = await tempDir("bad-acks");
			await writeFile(join(dir, "acknowledged.json"), JSON.stringify([bad]));
			await expect(readAcknowledged(dir)).rejects.toThrow(/is invalid/);
		}
	});
});

describe("acknowledgementsHash", () => {
	const a = entry("2.9.3", "items");
	const b = entry("2.9.3", "gt:gt.recipe.centrifuge", { untilBuildKey: "k" });
	const other = entry("2.9.2", "items");

	it("depends on the release's entries only, not on their order", () => {
		expect(acknowledgementsHash([a, b, other], "2.9.3")).toBe(
			acknowledgementsHash([b, a], "2.9.3"),
		);
		expect(acknowledgementsHash([a, b], "2.9.2")).toBe(sha256Hex("[]"));
	});

	it("changes when an entry of the release changes", () => {
		const base = acknowledgementsHash([a, b], "2.9.3");
		expect(acknowledgementsHash([a], "2.9.3")).not.toBe(base);
		expect(
			acknowledgementsHash([a, { ...b, reason: "re-reviewed" }], "2.9.3"),
		).not.toBe(base);
		expect(
			acknowledgementsHash([a, { ...b, untilBuildKey: "other" }], "2.9.3"),
		).not.toBe(base);
	});

	it("is the sha256 of the canonical JSON of the sorted entries", () => {
		expect(acknowledgementsHash([a], "2.9.3")).toBe(
			sha256Hex(
				'[{"gate":"G3","reason":"reviewed","release":"2.9.3","subject":"items"}]',
			),
		);
	});
});

describe("acknowledgementsFor", () => {
	it("turns every failure of every hard gate into an entry for that build", () => {
		const results: GateResult[] = [
			{
				gate: "G1",
				hard: true,
				status: "pass",
				summary: "",
				details: [],
				failures: [],
			},
			{
				gate: "G3",
				hard: true,
				status: "acknowledged",
				summary: "",
				details: [],
				failures: [
					{ subject: "items", detail: "x" },
					{ subject: "gt:gt.recipe.centrifuge", detail: "y" },
				],
			},
			{
				gate: "G4",
				hard: false,
				status: "fail",
				summary: "",
				details: [],
				failures: [{ subject: "recipes", detail: "z" }],
			},
		];
		expect(acknowledgementsFor("2.9.3", results, "reviewed", "b1")).toEqual([
			entry("2.9.3", "items", { untilBuildKey: "b1" }),
			entry("2.9.3", "gt:gt.recipe.centrifuge", { untilBuildKey: "b1" }),
		]);
	});

	it("refuses an empty reason", () => {
		const results: GateResult[] = [
			{
				gate: "G3",
				hard: true,
				status: "fail",
				summary: "",
				details: [],
				failures: [{ subject: "items", detail: "x" }],
			},
		];
		expect(() => acknowledgementsFor("2.9.3", results, "", "b1")).toThrow();
	});

	it("makes a rejected build pass when its entries are added (promotion)", async () => {
		const fixture = await buildCandidate(FIXTURE_RAW);
		const rejected = await buildCandidate(
			await rawCopy({
				lines: (file, lines) =>
					file === "server/gregtech-maps.jsonl"
						? lines.filter((l) => !l.includes('"map":"gt.recipe.centrifuge"'))
						: lines,
			}),
		);
		const input = {
			candidate: rejected,
			same: asBaseline(fixture),
			previous: asBaseline(fixture, { release: "2.9.2" }),
			thresholds: readThresholds(),
		};
		const before = runGates({ ...input, acknowledged: [] });
		expect(passed(before)).toBe(false);
		const acks = acknowledgementsFor(
			rejected.release,
			before,
			"reviewed",
			rejected.runKeys.buildKey,
		);
		expect(acks.map((a) => `${a.gate} ${a.subject}`)).toEqual([
			"G3 gt:gt.recipe.centrifuge",
			"G3 items",
			"G7 gt:gt.recipe.centrifuge",
		]);
		const after = runGates({ ...input, acknowledged: acks });
		expect(passed(after)).toBe(true);
		expect(after.map((r) => `${r.gate} ${r.status}`)).toEqual([
			"G1 pass",
			"G2 pass",
			"G3 acknowledged",
			"G4 pass",
			"G5 pass",
			"G7 acknowledged",
			"G8 pass",
		]);
		expect(after.map((r) => r.failures)).toEqual(before.map((r) => r.failures));
	});
});
