import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	downloadDir,
	type Index,
	layout,
	type Pointer,
	prefixExists,
	prune,
	readIndex,
	readPointer,
	type Store,
	uploadDir,
	writeIndex,
	writePointer,
} from "../src/index.ts";
import { BACKENDS, type Backend, temp } from "./helpers.ts";

const hex = (c: string) => c.repeat(64);

const pointer = (over: Partial<Pointer> = {}): Pointer => ({
	release: "2.9.3",
	schema: 1,
	buildKey: hex("b"),
	gameKey: hex("9"),
	staticKey: "no-static-stage",
	contentHash: hex("c"),
	tableHashes: { recipes: hex("1"), items: hex("2") },
	files: {
		"images.sqlite": {
			key: layout.db("2.9.3", hex("b"), "images.sqlite.zst"),
			sha256: hex("e"),
			size: 20,
		},
		"data.sqlite": {
			key: layout.db("2.9.3", hex("b"), "data.sqlite.zst"),
			sha256: hex("d"),
			size: 10,
		},
	},
	commit: "0123456789abcdef0123456789abcdef01234567",
	builtAt: "2026-12-20T10:00:00.000Z",
	runner: "local",
	previous: [hex("a")],
	...over,
});

/** Records which keys go up and come down, in order. */
function recording(store: Store, calls: string[]): Store {
	return {
		url: store.url,
		get: (key) => store.get(key),
		put: (key, body) => store.put(key, body),
		upload: async (key, path) => {
			await store.upload(key, path);
			calls.push(key);
		},
		download: async (key, path) => {
			const found = await store.download(key, path);
			calls.push(key);
			return found;
		},
		head: (key) => store.head(key),
		list: (prefix) => store.list(prefix),
		delete: (key) => store.delete(key),
		verify: () => store.verify(),
	};
}

async function filesIn(dir: string): Promise<string[]> {
	return (await readdir(dir, { recursive: true, withFileTypes: true }))
		.filter((e) => e.isFile())
		.map((e) => join(e.parentPath, e.name).slice(dir.length + 1))
		.sort();
}

describe.each(["file", "r2", "cffs"] as const)("the %s backend", (name) => {
	let backend: Backend;
	let store: Store;
	beforeEach(async () => {
		backend = await BACKENDS[name]();
		store = backend.store;
	});
	afterEach(() => backend.close());

	describe("objects", () => {
		it("verifies a store that is there", async () => {
			await store.verify();
			await store.verify();
		});

		it("round-trips bytes and strings, and overwrites", async () => {
			const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
			await store.put("a/bytes.bin", bytes);
			expect(await store.get("a/bytes.bin")).toEqual(bytes);
			expect(await store.head("a/bytes.bin")).toEqual({
				key: "a/bytes.bin",
				size: 256,
			});

			await store.put("a/text.json", "héllo\n");
			expect((await store.get("a/text.json"))?.toString("utf8")).toBe(
				"héllo\n",
			);
			expect((await store.head("a/text.json"))?.size).toBe(7);

			await store.put("a/bytes.bin", "short");
			expect((await store.get("a/bytes.bin"))?.toString()).toBe("short");
			expect((await store.head("a/bytes.bin"))?.size).toBe(5);
		});

		it("answers null or false for missing objects, and deletes them without error", async () => {
			const out = await temp("missing");
			expect(await store.get("nope/x")).toBeNull();
			expect(await store.head("nope/x")).toBeNull();
			expect(await store.download("nope/x", join(out, "x"))).toBe(false);
			expect(await readdir(out)).toEqual([]);
			await store.delete("nope/x");
			expect(await store.list("nope/")).toEqual([]);
		});

		it("deletes an object", async () => {
			await store.put("d/one", "1");
			await store.put("d/two", "2");
			await store.delete("d/one");
			expect(await store.get("d/one")).toBeNull();
			expect((await store.list("d/")).map((o) => o.key)).toEqual(["d/two"]);
		});

		it("uploads a local file and downloads it to a path through <path>.part", async () => {
			const dir = await temp("transfer");
			const body = randomBytes(2 * 2 ** 20 + 17);
			await writeFile(join(dir, "pack.zip"), body);
			await store.upload("packs/2.9.3/x.zip", join(dir, "pack.zip"));
			expect(await store.head("packs/2.9.3/x.zip")).toEqual({
				key: "packs/2.9.3/x.zip",
				size: body.length,
			});

			const target = join(dir, "nested", "deeper", "copy.zip");
			expect(await store.download("packs/2.9.3/x.zip", target)).toBe(true);
			expect(await readFile(target)).toEqual(body);
			expect(await filesIn(dir)).toEqual([
				"nested/deeper/copy.zip",
				"pack.zip",
			]);
		});

		it("rejects keys that break the layout's rules", async () => {
			for (const key of ["", "../x", "/abs", "a//b", "a/./b", "a/..", "x.part"])
				await expect(store.get(key), key).rejects.toThrow(/invalid store key/);
			await expect(store.put("a/../../x", "")).rejects.toThrow(
				/invalid store key/,
			);
			await expect(store.list("../")).rejects.toThrow(/invalid store prefix/);
		});
	});

	describe("list", () => {
		it("returns every object under a string prefix, sorted by key, across pages", async () => {
			const keys = [
				"db/2.9.3/abd/x",
				"index.json",
				"db/2.9.3/abc/report.json",
				"db/2.9.30/x",
				"db/2.9.3/ab",
				"pointers/2.9.3.json",
				"db/2.9.3/abc/data.sqlite.zst",
			];
			for (const [i, key] of keys.entries())
				await store.put(key, "x".repeat(i));

			expect(await store.list("db/2.9.3/")).toEqual([
				{ key: "db/2.9.3/ab", size: 4 },
				{ key: "db/2.9.3/abc/data.sqlite.zst", size: 6 },
				{ key: "db/2.9.3/abc/report.json", size: 2 },
				{ key: "db/2.9.3/abd/x", size: 0 },
			]);
			expect((await store.list("db/2.9.3/abc")).map((o) => o.key)).toEqual([
				"db/2.9.3/abc/data.sqlite.zst",
				"db/2.9.3/abc/report.json",
			]);
			expect((await store.list("db/2.9.3")).map((o) => o.key)).toContain(
				"db/2.9.30/x",
			);
			expect((await store.list("index.json")).map((o) => o.key)).toEqual([
				"index.json",
			]);
			expect((await store.list("")).map((o) => o.key)).toEqual(
				[...keys].sort(),
			);
		});

		it("sorts in UTF-8 byte order, as S3 does", async () => {
			for (const key of ["z/\u{1F600}", "z/�", "z/e", "z/é"])
				await store.put(key, "");
			expect((await store.list("z/")).map((o) => o.key)).toEqual([
				"z/e",
				"z/é",
				"z/�",
				"z/\u{1F600}",
			]);
		});
	});

	describe("directories", () => {
		it("uploads and downloads a tree, done markers last, skipping *.part", async () => {
			const src = await temp("raw");
			const files: Record<string, string> = {
				"server/run.json": "{}",
				"server/recipes.jsonl.gz": "r",
				"server/done": "",
				"client/icons/sheet.zip": "i",
				"client/done": "",
			};
			for (const [path, body] of Object.entries(files)) {
				await mkdir(join(src, path, ".."), { recursive: true });
				await writeFile(join(src, path), body);
			}
			await writeFile(join(src, "server", "mobs.jsonl.gz.part"), "half");

			const up: string[] = [];
			const prefix = layout.raw("2.9.3", "game", hex("9"));
			// A prefix without its trailing slash still names the directory.
			expect(
				await uploadDir(recording(store, up), prefix.slice(0, -1), src),
			).toBe(5);
			expect(up.slice(-2).sort()).toEqual([
				`${prefix}client/done`,
				`${prefix}server/done`,
			]);
			expect((await store.list(prefix)).map((o) => o.key)).toEqual(
				Object.keys(files)
					.map((f) => `${prefix}${f}`)
					.sort(),
			);
			expect(await prefixExists(store, prefix)).toBe(true);
			expect(
				await prefixExists(store, layout.raw("2.9.3", "game", "other")),
			).toBe(false);

			const out = await temp("raw-copy");
			const down: string[] = [];
			expect(await downloadDir(recording(store, down), prefix, out)).toBe(5);
			expect(down.slice(-2).every((k) => k.endsWith("/done"))).toBe(true);
			expect(await filesIn(out)).toEqual(Object.keys(files).sort());
			for (const [path, body] of Object.entries(files))
				expect(await readFile(join(out, path), "utf8")).toBe(body);
		});

		it("downloads nothing from an empty prefix", async () => {
			expect(await downloadDir(store, "raw/none/", await temp("empty"))).toBe(
				0,
			);
		});
	});

	describe("prune", () => {
		it("deletes raw input and builds that are not kept, and never the current pointer's", async () => {
			const r = "2.9.3";
			const put = (key: string) => store.put(key, "x");
			for (const g of ["g1", "g2", "g3"]) {
				await put(`${layout.raw(r, "game", g)}server/done`);
				await put(`${layout.raw(r, "game", g)}client/done`);
			}
			for (const s of ["s1", "s2"])
				await put(`${layout.raw(r, "static", s)}run.json`);
			for (const b of ["b1", "b2", "b3", "b4"]) {
				await put(layout.db(r, b, "data.sqlite.zst"));
				await put(layout.db(r, b, "report.json"));
			}
			const untouched = [
				layout.rejected(r, "b0", "report.json"),
				layout.changes(r, "b4", "p1"),
				layout.pack(r, hex("f")),
				layout.logs(r, "g1", 1, "server.log.zst"),
				`${layout.raw("2.9.2", "game", "g1")}server/done`,
				"raw/2.9.3/game/stray",
			];
			for (const key of untouched) await put(key);
			await writePointer(
				store,
				pointer({
					buildKey: "b4",
					gameKey: "g3",
					staticKey: "s2",
					previous: ["b3"],
				}),
			);

			const deleted = await prune(store, r, {
				rawGame: ["g2"],
				rawStatic: [],
				builds: ["b3", "b2"],
			});
			const expected = [
				layout.db(r, "b1", "data.sqlite.zst"),
				layout.db(r, "b1", "report.json"),
				`${layout.raw(r, "game", "g1")}client/done`,
				`${layout.raw(r, "game", "g1")}server/done`,
				`${layout.raw(r, "static", "s1")}run.json`,
			];
			expect(deleted).toEqual(expected);
			const left = (await store.list("")).map((o) => o.key);
			for (const key of expected) expect(left).not.toContain(key);
			for (const key of untouched) expect(left).toContain(key);
			for (const key of [
				`${layout.raw(r, "game", "g2")}server/done`,
				`${layout.raw(r, "game", "g3")}server/done`,
				`${layout.raw(r, "static", "s2")}run.json`,
				layout.db(r, "b2", "report.json"),
				layout.db(r, "b4", "report.json"),
			])
				expect(left).toContain(key);

			expect(
				await prune(store, r, {
					rawGame: ["g2"],
					rawStatic: [],
					builds: ["b3", "b2"],
				}),
			).toEqual([]);
		});
	});

	describe("prune of the rolling daily slot", () => {
		it("keeps only the packs it is told to keep", async () => {
			const r = "daily";
			for (const sha of ["a", "b", "c"])
				await store.put(layout.pack(r, hex(sha)), "x");
			await store.put(layout.pack("2.9.3", hex("a")), "x");
			const deleted = await prune(store, r, {
				rawGame: [],
				rawStatic: [],
				builds: [],
				packs: [hex("b"), hex("c")],
			});
			expect(deleted).toEqual([layout.pack(r, hex("a"))]);
			const left = (await store.list("packs/")).map((o) => o.key);
			expect(left).toContain(layout.pack("2.9.3", hex("a")));
			expect(
				await prune(store, "2.9.3", { rawGame: [], rawStatic: [], builds: [] }),
			).toEqual([]);
		});
	});

	describe("pointers and the index", () => {
		it("round-trips a pointer in canonical form", async () => {
			const p = pointer();
			await writePointer(store, p);
			expect(await readPointer(store, "2.9.3")).toEqual(p);
			const text =
				(await store.get(layout.pointer("2.9.3")))?.toString("utf8") ?? "";
			expect(text.endsWith("}\n")).toBe(true);
			expect(text).toContain('\n  "release": "2.9.3",\n');
			// Records are written in key order whatever order the caller built them in.
			expect(text.indexOf('"data.sqlite"')).toBeLessThan(
				text.indexOf('"images.sqlite"'),
			);
			expect(text.indexOf('"items"')).toBeLessThan(text.indexOf('"recipes"'));
			expect(await readPointer(store, "2.9.2")).toBeNull();
		});

		it("refuses invalid pointers on write and on read", async () => {
			await expect(
				writePointer(store, { ...pointer(), extra: 1 } as Pointer),
			).rejects.toThrow(/invalid/);
			await expect(
				writePointer(store, pointer({ buildKey: "../x" })),
			).rejects.toThrow(/invalid/);
			await expect(
				writePointer(store, pointer({ builtAt: "yesterday" })),
			).rejects.toThrow(/invalid/);

			const p = pointer();
			const files = {
				...p.files,
				"data.sqlite": { ...p.files["data.sqlite"], codec: "zstd" },
			};
			await expect(
				writePointer(store, { ...p, files } as Pointer),
			).rejects.toThrow(/invalid/);
			await store.put(
				layout.pointer("2.9.3"),
				JSON.stringify({ ...p, addedLater: true }),
			);
			await expect(readPointer(store, "2.9.3")).rejects.toThrow(/invalid/);

			await store.put(layout.pointer("2.9.2"), JSON.stringify(pointer()));
			await expect(readPointer(store, "2.9.2")).rejects.toThrow(
				/names release 2\.9\.3/,
			);
			await store.put(layout.pointer("2.9.1"), "{");
			await expect(readPointer(store, "2.9.1")).rejects.toThrow(/is not JSON/);
		});

		it("round-trips the index and refuses a release listed twice", async () => {
			expect(await readIndex(store)).toBeNull();
			const p = pointer();
			const index: Index = {
				releases: [
					{
						release: "2.9.2",
						status: "pending",
						reason: "waiting for the GT API era adapter",
						channel: "stable",
						schema: null,
						buildKey: null,
						contentHash: null,
						files: null,
					},
					{
						release: "2.9.3",
						status: "active",
						reason: null,
						channel: "stable",
						schema: p.schema,
						buildKey: p.buildKey,
						contentHash: p.contentHash,
						files: p.files,
					},
				],
			};
			await writeIndex(store, index);
			expect(await readIndex(store)).toEqual(index);
			const text = (await store.get(layout.index))?.toString("utf8") ?? "";
			expect(text).toBe(
				`${JSON.stringify(
					{
						releases: index.releases.map((e) => ({
							...e,
							files:
								e.files === null
									? null
									: {
											"data.sqlite": e.files["data.sqlite"],
											"images.sqlite": e.files["images.sqlite"],
										},
						})),
					},
					null,
					2,
				)}\n`,
			);

			const [first] = index.releases;
			if (first === undefined) throw new Error("unreachable");
			await expect(
				writeIndex(store, { releases: [first, first] }),
			).rejects.toThrow(/each release appears once/);
		});

		it("reads an index with fields it does not know, and drops them", async () => {
			const p = pointer();
			const entry = {
				release: "2.9.3",
				status: "active",
				reason: null,
				channel: "stable",
				schema: p.schema,
				buildKey: p.buildKey,
				contentHash: p.contentHash,
				files: p.files,
			} as const;
			const later = {
				releases: [
					{
						...entry,
						addedLater: 1,
						files: {
							"data.sqlite": { ...p.files["data.sqlite"], codec: "zstd" },
						},
					},
				],
				generatedBy: "a newer almanac",
			};
			await store.put(layout.index, JSON.stringify(later));
			expect(await readIndex(store)).toEqual({
				releases: [
					{ ...entry, files: { "data.sqlite": p.files["data.sqlite"] } },
				],
			});

			await writeIndex(store, later as unknown as Index);
			const written = JSON.parse(
				(await store.get(layout.index))?.toString("utf8") ?? "",
			);
			expect(written).toEqual({
				releases: [
					{ ...entry, files: { "data.sqlite": p.files["data.sqlite"] } },
				],
			});
		});
	});
});
