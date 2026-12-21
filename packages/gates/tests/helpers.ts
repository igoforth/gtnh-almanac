import {
	copyFile,
	cp,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildRelease, readKeys } from "@gtnh-almanac/build";
import { SCHEMA_VERSION } from "@gtnh-almanac/schema";
import { expect } from "vitest";
import type {
	Baseline,
	Candidate,
	GateId,
	GateResult,
	RunKeys,
} from "../src/types.ts";

/** The builder's hand-written raw fixture: both sides, every collector. */
export const FIXTURE_RAW = join(
	import.meta.dirname,
	"..",
	"..",
	"build",
	"tests",
	"fixtures",
	"raw",
);

export const tempDir = (prefix: string) =>
	mkdtemp(join(tmpdir(), `almanac-gates-${prefix}-`));

type Side = "server" | "client";
type RunJson = { collectors: { id: string; status: string }[] } & Record<
	string,
	unknown
>;

export interface RawEdits {
	/** Rewrites the lines of each `<side>/<collector>.jsonl`; `file` is `server/crafting.jsonl` and so on. */
	lines?: (file: string, lines: string[]) => string[];
	/** Edits a side's parsed `run.json` in place. */
	run?: (side: Side, run: RunJson) => void;
	/** Paths to delete, relative to the raw dir, such as `server/done` or a whole side, `client`. */
	remove?: string[];
}

/** A copy of the fixture raw dir with `edits` applied. */
export async function rawCopy(edits: RawEdits = {}): Promise<string> {
	const dir = await tempDir("raw");
	await cp(FIXTURE_RAW, dir, { recursive: true });
	for (const side of ["server", "client"] as const) {
		for (const name of await readdir(join(dir, side))) {
			const path = join(dir, side, name);
			if (name.endsWith(".jsonl") && edits.lines !== undefined) {
				const lines = (await readFile(path, "utf8"))
					.split("\n")
					.filter((l) => l !== "");
				await writeFile(
					path,
					`${edits.lines(`${side}/${name}`, lines).join("\n")}\n`,
				);
			} else if (name === "run.json" && edits.run !== undefined) {
				const run = JSON.parse(await readFile(path, "utf8")) as RunJson;
				edits.run(side, run);
				await writeFile(path, JSON.stringify(run, null, 2));
			}
		}
	}
	for (const path of edits.remove ?? [])
		await rm(join(dir, path), { recursive: true });
	return dir;
}

let builds = 0;

/** Builds raw input into a fresh directory and describes the result as a candidate. */
export async function buildCandidate(
	rawDir: string,
	runKeys: Partial<RunKeys> = {},
): Promise<Candidate> {
	builds++;
	const outDir = await tempDir("build");
	const report = await buildRelease({ rawDir, outDir });
	return {
		release: report.release,
		runKeys: {
			packKey: "pack-1",
			gameKey: "game-1",
			staticKey: "static-1",
			buildKey: `build-${builds}`,
			...runKeys,
		},
		userVersion: SCHEMA_VERSION,
		report,
		keys: await readKeys(join(outDir, "keys.jsonl.zst")),
		dbPath: join(outDir, "data.sqlite"),
		imagesPath: join(outDir, report.images.file),
	};
}

/** A build as a published baseline, with its own build key. */
export const asBaseline = (
	build: Candidate,
	changes: { release?: string; runKeys?: Partial<RunKeys> } = {},
): Baseline => ({
	release: changes.release ?? build.release,
	runKeys: {
		...build.runKeys,
		buildKey: `published-${build.runKeys.buildKey}`,
		...changes.runKeys,
	},
	userVersion: build.userVersion,
	report: build.report,
	keys: build.keys,
});

/** A copy of the candidate's database changed by `sql`, run writable. */
export async function alteredCopy(
	candidate: Candidate,
	sql: string,
): Promise<Candidate> {
	const dir = await tempDir("altered");
	const dbPath = join(dir, "data.sqlite");
	await copyFile(candidate.dbPath, dbPath);
	const db = new DatabaseSync(dbPath);
	db.exec(sql);
	db.close();
	return { ...candidate, dbPath };
}

export const gateOf = (results: readonly GateResult[], gate: GateId) => {
	const result = results.find((r) => r.gate === gate);
	if (result === undefined) throw new Error(`no ${gate} result`);
	return result;
};

export const subjectsOf = (results: readonly GateResult[], gate: GateId) =>
	gateOf(results, gate).failures.map((f) => f.subject);

/** Display names from the fixture: public log lines may hold counts, keys and names, never game text. */
const GAME_TEXT = [
	"Iron Ingot",
	"Iron Plate",
	"RE-Battery",
	"Oak Wood Planks",
	"Stick",
	"Molten Steel",
	"Macerator",
	"Pulverizer",
	"Crafting Station",
	"mEnabled",
	"per-item reading",
];

export function expectPublicSafe(results: readonly GateResult[]): void {
	for (const r of results) {
		for (const line of [r.summary, ...r.details]) {
			for (const text of GAME_TEXT) expect(line).not.toContain(text);
			expect(line).not.toContain("\n");
		}
	}
}
