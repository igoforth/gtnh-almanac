import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { FileStore, openStore } from "../src/index.ts";
import { temp } from "./helpers.ts";

const everything = async (dir: string) =>
	(await readdir(dir, { recursive: true })).sort();

describe("the file backend", () => {
	it("keeps one plain file per object and names itself with a file URL", async () => {
		const dir = await temp("plain");
		const store = new FileStore(dir);
		await store.put("db/2.9.3/k/report.json", "{}\n");
		expect(
			await readFile(join(dir, "db", "2.9.3", "k", "report.json"), "utf8"),
		).toBe("{}\n");
		expect(store.url).toBe(pathToFileURL(dir).href);
		expect(store.url.startsWith("file:///")).toBe(true);
		expect(await openStore(store.url).get("db/2.9.3/k/report.json")).toEqual(
			Buffer.from("{}\n"),
		);
	});

	it("writes atomically: no .part file survives, and a failed write keeps the old object", async () => {
		const dir = await temp("atomic");
		const store = new FileStore(dir);
		await store.put("a/x", "old");
		await expect(
			store.upload("a/x", join(dir, "no-such-file")),
		).rejects.toThrow(/ENOENT/);
		expect((await store.get("a/x"))?.toString()).toBe("old");

		// Twenty racing writers: the object ends up as exactly one of them.
		const bodies = Array.from({ length: 20 }, (_, i) => `${i}`.repeat(10_000));
		await Promise.all(bodies.map((b) => store.put("a/x", b)));
		expect(bodies).toContain((await store.get("a/x"))?.toString());
		expect(await everything(dir)).toEqual(["a", "a/x"]);
	});

	it("ignores the .part files an interrupted write leaves behind", async () => {
		const dir = await temp("crash");
		const store = new FileStore(dir);
		await mkdir(join(dir, "a"), { recursive: true });
		await writeFile(join(dir, "a", "x.1234.part"), "half");
		await writeFile(join(dir, "a", "y.part"), "half");
		expect(await store.list("")).toEqual([]);
		expect(await store.head("a/x")).toBeNull();
		await store.put("a/x", "whole");
		expect(await store.list("a/")).toEqual([{ key: "a/x", size: 5 }]);
	});

	it("removes the directories a delete empties, and only those", async () => {
		const dir = await temp("dirs");
		const store = new FileStore(dir);
		await store.put("raw/2.9.3/game/k1/server/done", "");
		await store.put("raw/2.9.3/game/k2/server/done", "");
		await store.delete("raw/2.9.3/game/k1/server/done");
		expect(await everything(dir)).toEqual([
			"raw",
			"raw/2.9.3",
			"raw/2.9.3/game",
			"raw/2.9.3/game/k2",
			"raw/2.9.3/game/k2/server",
			"raw/2.9.3/game/k2/server/done",
		]);
		await store.delete("raw/2.9.3/game/k2/server/done");
		expect(await everything(dir)).toEqual([]);
		expect(await readdir(dir)).toEqual([]);
	});

	it("creates its directory on verify", async () => {
		const dir = join(await temp("verify"), "nested", "store");
		await new FileStore(dir).verify();
		expect(await readdir(dir)).toEqual([]);
	});

	it("treats a directory as no object", async () => {
		const store = new FileStore(await temp("dir-key"));
		await store.put("a/b/c", "x");
		expect(await store.get("a/b")).toBeNull();
		expect(await store.head("a/b")).toBeNull();
		await store.delete("a/b");
		expect(await store.get("a/b/c")).not.toBeNull();
	});
});
