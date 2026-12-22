import {
	chmod,
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	type Overrides,
	type Release,
	serializeCatalog,
} from "@gtnh-almanac/catalog";
import { layout, openStore, readPointer, uploadDir } from "@gtnh-almanac/store";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runExport } from "../src/commands/export.ts";
import { runIndex } from "../src/commands/index.ts";
import { runPromote } from "../src/commands/promote.ts";
import { runPull } from "../src/commands/pull.ts";
import { runRelease } from "../src/commands/release.ts";
import {
	NO_STATIC_STAGE,
	readTrees,
	runKeys,
	type Trees,
} from "../src/runkeys.ts";

const FIXTURE_RAW = join(
	import.meta.dirname,
	"..",
	"..",
	"build",
	"tests",
	"fixtures",
	"raw",
);
const sha = (c: string) => c.repeat(64);

const release: Release = {
	id: "2.9.3",
	label: "2.9.3",
	channel: "stable",
	line: "2.9",
	date: "2026-12-13",
	maxJava: 26,
	jdk: 25,
	status: "active",
	reason: null,
	server: {
		url: "https://downloads.example/server.zip",
		size: 1,
		sha256: sha("a"),
	},
	client: {
		url: "https://downloads.example/client.zip",
		size: 1,
		sha256: sha("b"),
	},
	manifest: null,
	translations: null,
	languages: [],
};
const overridesA: Overrides = {
	enabledFrom: "2.9.3",
	releases: {},
	disableMods: [],
};
// A different override gives a different game key, so the second build is a new build of the same release.
const overridesB: Overrides = {
	...overridesA,
	disableMods: [{ mod: "Opis", reason: "test" }],
};

const env = { ...process.env };
let root: string;
let catalogDir: string;
let ghLog: string;
let trees: Trees;

const writeOverrides = (o: Overrides) =>
	writeFile(
		join(catalogDir, "overrides.json"),
		`${JSON.stringify(o, null, 2)}\n`,
	);

/** Stores raw input for a release's game key, as a finished game stage would. */
async function storeRaw(
	overrides: Overrides,
	edit?: (file: string, lines: string[]) => string[],
) {
	const keys = runKeys(release, overrides, trees);
	const dir = join(root, `raw-${keys.gameKey.slice(0, 8)}`);
	await cp(FIXTURE_RAW, dir, { recursive: true });
	if (edit !== undefined) {
		for (const name of await readdir(join(dir, "server"))) {
			if (!name.endsWith(".jsonl")) continue;
			const path = join(dir, "server", name);
			const lines = (await readFile(path, "utf8"))
				.split("\n")
				.filter((l) => l !== "");
			await writeFile(path, `${edit(`server/${name}`, lines).join("\n")}\n`);
		}
	}
	// The game stage stores server/ and client/; the static stage stores its own directory under its key.
	const staticDir = join(root, `static-${keys.gameKey.slice(0, 8)}`);
	await rename(join(dir, "static"), staticDir);
	await uploadDir(
		openStore(),
		layout.raw(release.id, "game", keys.gameKey),
		dir,
	);
	if (keys.staticKey !== NO_STATIC_STAGE) {
		await uploadDir(
			openStore(),
			layout.raw(release.id, "static", keys.staticKey),
			staticDir,
		);
	}
	return keys;
}

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "almanac-pipeline-"));
	catalogDir = join(root, "catalog");
	await mkdir(catalogDir);
	await writeFile(
		join(catalogDir, "releases.json"),
		serializeCatalog([release]),
	);
	await writeOverrides(overridesA);
	await writeFile(join(catalogDir, "acknowledged.json"), "[]\n");
	ghLog = join(root, "gh.log");
	const gh = join(root, "gh");
	await writeFile(
		gh,
		`#!/bin/sh\necho "$@" >> "${ghLog}"\nif [ "$1 $2" = "issue list" ]; then echo "[]"; fi\n`,
	);
	await chmod(gh, 0o755);
	process.env.ALMANAC_STORE = `file://${join(root, "store")}`;
	process.env.ALMANAC_WORK = join(root, "work");
	process.env.ALMANAC_GH = gh;
	delete process.env.GITHUB_STEP_SUMMARY;
	delete process.env.GITHUB_OUTPUT;
	trees = await readTrees();
});

afterAll(() => {
	process.env = env;
	process.exitCode = 0;
});

describe("publish, reject, index (DESIGN §18 M4)", () => {
	let first: ReturnType<typeof runKeys>;
	let second: ReturnType<typeof runKeys>;

	it("publishes a first build from stored raw input without launching the game", async () => {
		first = await storeRaw(overridesA);
		await runExport(release.id, { catalogDir, stage: "auto", force: false });
		expect(process.exitCode ?? 0).toBe(0);
		const pointer = await readPointer(openStore(), release.id);
		expect(pointer?.buildKey).toBe(first.buildKey);
		expect(pointer?.previous).toEqual([]);
	});

	it("does nothing when the plan finds the pointer already at this build", async () => {
		await runExport(release.id, { catalogDir, stage: "auto", force: false });
		expect((await readPointer(openStore(), release.id))?.buildKey).toBe(
			first.buildKey,
		);
	});

	it("rejects a build that lost a category (G3), keeps the pointer, and keeps the report in rejected/", async () => {
		await writeOverrides(overridesB);
		second = await storeRaw(overridesB, (file, lines) =>
			file === "server/gregtech-maps.jsonl"
				? lines.filter((l) => !l.includes("gt.recipe.fusionreactor"))
				: lines,
		);
		await runExport(release.id, { catalogDir, stage: "auto", force: false });
		expect(process.exitCode).toBe(1);
		process.exitCode = 0;
		const store = openStore();
		expect((await readPointer(store, release.id))?.buildKey).toBe(
			first.buildKey,
		);
		const rejected = JSON.parse(
			(
				(await store.get(
					layout.rejected(release.id, second.buildKey, "report.json"),
				)) as Buffer
			).toString("utf8"),
		) as {
			gates: {
				gate: string;
				status: string;
				failures: { subject: string }[];
			}[];
		};
		const g3 = rejected.gates.find((g) => g.gate === "G3");
		expect(g3?.status).toBe("fail");
		expect(g3?.failures.map((f) => f.subject)).toContain(
			"gt:gt.recipe.fusionreactor",
		);
	});

	it("keeps the raw input of a rejected build when old input is pruned", async () => {
		await runIndex({ catalogDir, issues: false, prune: true });
		for (const { gameKey } of [first, second]) {
			const kept = await openStore().list(
				layout.raw(release.id, "game", gameKey),
			);
			expect(kept.length).toBeGreaterThan(0);
		}
	});

	it("opens an export-failure issue for the rejected release", async () => {
		await runIndex({ catalogDir, issues: true });
		const calls = await readFile(ghLog, "utf8");
		expect(calls).toContain("issue list --label export-failure");
		expect(calls).toMatch(
			/issue create --title export failure: 2\.9\.3 --label export-failure --body/,
		);
		const index = JSON.parse(
			((await openStore().get(layout.index)) as Buffer).toString("utf8"),
		) as { releases: { release: string; buildKey: string }[] };
		expect(index.releases).toEqual([
			expect.objectContaining({ release: "2.9.3", buildKey: first.buildKey }),
		]);
	});

	it("does not retry a rejected build until its acknowledgements change", async () => {
		await runExport(release.id, { catalogDir, stage: "auto", force: false });
		expect(process.exitCode ?? 0).toBe(0);
		expect((await readPointer(openStore(), release.id))?.buildKey).toBe(
			first.buildKey,
		);
	});

	it("pulls the published database, verified and decompressed", async () => {
		const out = join(root, "pulled", "gtnh-2.9.3.sqlite");
		await runPull(release.id, { out, images: true });
		const db = new DatabaseSync(out, { readOnly: true });
		expect({ ...db.prepare("PRAGMA application_id").get() }).toEqual({
			application_id: 1196707400,
		});
		expect(
			Number(
				(db.prepare("SELECT count(*) AS n FROM recipes").get() as { n: number })
					.n,
			),
		).toBeGreaterThan(0);
		db.close();
		const images = new DatabaseSync(
			out.replace(/\.sqlite$/, ".images.sqlite"),
			{ readOnly: true },
		);
		expect(
			Number(
				(
					images.prepare("SELECT count(*) AS n FROM icons").get() as {
						n: number;
					}
				).n,
			),
		).toBeGreaterThan(0);
		images.close();
	});

	it("promotes the rejected build with a reason, writing its acknowledgements", async () => {
		await runPromote(release.id, second.buildKey, {
			catalogDir,
			reason: "fusion map removed on purpose in this test",
		});
		const pointer = await readPointer(openStore(), release.id);
		expect(pointer?.buildKey).toBe(second.buildKey);
		expect(pointer?.previous).toEqual([first.buildKey]);
		const acknowledged = JSON.parse(
			await readFile(join(catalogDir, "acknowledged.json"), "utf8"),
		) as { gate: string; subject: string }[];
		expect(acknowledged).toContainEqual(
			expect.objectContaining({
				gate: "G3",
				subject: "gt:gt.recipe.fusionreactor",
			}),
		);
		const index = JSON.parse(
			((await openStore().get(layout.index)) as Buffer).toString("utf8"),
		) as {
			releases: { buildKey: string }[];
		};
		expect(index.releases[0]?.buildKey).toBe(second.buildKey);
	});

	it("rolls back to the previous build", async () => {
		await runPromote(release.id, first.buildKey, { catalogDir });
		const pointer = await readPointer(openStore(), release.id);
		expect(pointer?.buildKey).toBe(first.buildKey);
		expect(pointer?.previous).toEqual([second.buildKey]);
	});

	it("re-runs only the gates of a rejected build whose acknowledgements changed, and publishes it", async () => {
		await rm(join(root, "work"), { recursive: true, force: true });
		await runExport(release.id, {
			catalogDir,
			stage: "auto",
			force: false,
			expect: "gate",
		});
		expect(process.exitCode ?? 0).toBe(0);
		const pointer = await readPointer(openStore(), release.id);
		expect(pointer?.buildKey).toBe(second.buildKey);
		expect(Object.keys(pointer?.files ?? {}).sort()).toEqual([
			"data.sqlite",
			"images.sqlite",
		]);
	});

	describe("almanac release", () => {
		const TAG = "data-2.9.3";
		const DATA = "gtnh-2.9.3.sqlite.zst";
		const IMAGES = "gtnh-2.9.3.images.sqlite.zst";
		let stubDir: string;
		const calls = async () =>
			(await readFile(join(stubDir, "log"), "utf8"))
				.split("\n")
				.filter((l) => l !== "" && !/^release (list|view)/.test(l))
				.map((l) => l.replaceAll(/\S*almanac-release-[^/\s]*\//g, ""));
		/** What GitHub would now show, built from what the stub received. */
		const setView = async (over: object = {}) => {
			const index = JSON.parse(
				((await openStore().get(layout.index)) as Buffer).toString("utf8"),
			) as { releases: { files: Record<string, { sha256: string }> }[] };
			const files = index.releases[0]?.files;
			await writeFile(
				join(stubDir, "list"),
				JSON.stringify([{ tagName: TAG }]),
			);
			await writeFile(
				join(stubDir, "view"),
				JSON.stringify({
					tagName: TAG,
					isDraft: false,
					body: (await readFile(join(stubDir, "notes"), "utf8"))
						.trim()
						.replaceAll("\n", "\r\n"),
					assets: [
						{ name: DATA, digest: `sha256:${files?.["data.sqlite"]?.sha256}` },
						{
							name: IMAGES,
							digest: `sha256:${files?.["images.sqlite"]?.sha256}`,
						},
					],
					...over,
				}),
			);
			await writeFile(join(stubDir, "log"), "");
		};

		beforeAll(async () => {
			await runIndex({ catalogDir });
			stubDir = join(root, "gh-release");
			await mkdir(stubDir);
			await writeFile(join(stubDir, "list"), "[]");
			const stub = join(stubDir, "gh");
			await writeFile(
				stub,
				`#!/bin/sh
echo "$@" >> "${stubDir}/log"
case "$2" in
  list) cat "${stubDir}/list" ;;
  view) cat "${stubDir}/view" ;;
  edit) for last; do :; done; cp "$last" "${stubDir}/notes" ;;
esac
`,
			);
			await chmod(stub, 0o755);
			process.env.ALMANAC_GH = stub;
		});

		it("creates a draft, uploads the databases, and only then makes it public", async () => {
			await runRelease({});
			expect(await calls()).toEqual([
				`release create ${TAG} --draft --title GTNH 2.9.3 data --notes-file notes.md`,
				`release upload ${TAG} ${DATA} --clobber`,
				`release upload ${TAG} ${IMAGES} --clobber`,
				`release edit ${TAG} --draft=false --latest=true --notes-file notes.md`,
			]);
			const notes = await readFile(join(stubDir, "notes"), "utf8");
			expect(notes).toContain("CC BY-NC-SA 4.0");
			expect(notes).toContain("NOT APPROVED BY OR ASSOCIATED WITH MOJANG");
		});

		it("leaves a release alone that already has the current build", async () => {
			await setView();
			await runRelease({});
			expect(await calls()).toEqual([]);
		});

		it("replaces changed files, removes extra ones, and finishes an interrupted draft", async () => {
			await setView({
				isDraft: true,
				assets: [
					{ name: DATA, digest: `sha256:${sha("0")}` },
					{ name: "old.zst", digest: null },
				],
			});
			await runRelease({});
			expect(await calls()).toEqual([
				`release upload ${TAG} ${DATA} --clobber`,
				`release upload ${TAG} ${IMAGES} --clobber`,
				`release delete-asset ${TAG} old.zst --yes`,
				`release edit ${TAG} --draft=false --latest=true --notes-file notes.md`,
			]);
		});
	});
});
