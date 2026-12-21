import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fetchPack, PackChangedError } from "../src/fetch.ts";
import { parseStartScript, usernameCache } from "../src/server.ts";
import { DISABLED_DIR, disableMods } from "../src/shape/mods.ts";
import { serverJvmFlags, serverProperties } from "../src/shape/server.ts";

const temp = (prefix: string) => mkdtemp(join(tmpdir(), `almanac-${prefix}-`));

describe("the pack's start script", () => {
	it("yields the argument file, jar, properties and program arguments", () => {
		const script = `#!/usr/bin/env bash
while true
do
   java -Xms6G -Xmx6G -Dfml.readTimeout=180 -Duser.language=en @java9args.txt -jar lwjgl3ify-forgePatches.jar nogui
    echo "Rebooting in:"
done
`;
		expect(parseStartScript(script)).toEqual({
			properties: ["-Dfml.readTimeout=180", "-Duser.language=en"],
			argFiles: ["@java9args.txt"],
			jar: "lwjgl3ify-forgePatches.jar",
			args: ["nogui"],
		});
	});

	it("takes the program arguments after an argument file that names the jar itself (2.4.0–2.5.1)", () => {
		expect(
			parseStartScript(
				"   java -Xms6G -Xmx6G -Dfml.readTimeout=180 @java9args.txt nogui\n",
			),
		).toEqual({
			properties: ["-Dfml.readTimeout=180"],
			argFiles: ["@java9args.txt"],
			jar: null,
			args: ["nogui"],
		});
	});

	it("fails when there is no java line", () => {
		expect(() => parseStartScript("echo hi\n")).toThrow(
			/no `java … -jar …` or/,
		);
	});
});

describe("shape", () => {
	it("knows the client's account under its offline UUID, as Forge spells it", () => {
		expect(JSON.parse(usernameCache())).toEqual({
			"97cd71da-abc3-31ae-a8d2-0690af8ce541": "almanac",
		});
	});

	it("writes a headless server.properties on the chosen port", () => {
		const props = serverProperties(25599);
		expect(props).toContain("server-port=25599\n");
		expect(props).toContain("online-mode=false\n");
		expect(props).toContain("level-type=FLAT\n");
	});

	it("adds compact object headers on JDK 25 only", () => {
		expect(serverJvmFlags(25)).toContain("-XX:+UseCompactObjectHeaders");
		expect(serverJvmFlags(21)).not.toContain("-XX:+UseCompactObjectHeaders");
	});

	it("moves only the jars of disabled mods", async () => {
		const mods = await temp("mods");
		for (const jar of [
			"Opis-1.4.12-mapless.jar",
			"OpisAddon-1.0.jar",
			"CraftPresence-2.5.jar",
			"gregtech-5.09.54.279.jar",
		]) {
			await writeFile(join(mods, jar), "");
		}
		const moved = await disableMods(mods, [
			{ mod: "Opis", reason: "r" },
			{ mod: "CraftPresence", reason: "r" },
		]);
		expect(moved).toEqual(["CraftPresence-2.5.jar", "Opis-1.4.12-mapless.jar"]);
		expect(
			(await readdir(mods)).filter((f) => f.endsWith(".jar")).sort(),
		).toEqual(["OpisAddon-1.0.jar", "gregtech-5.09.54.279.jar"]);
		expect((await readdir(join(mods, DISABLED_DIR))).sort()).toEqual(moved);
	});
});

describe("fetch", () => {
	const body = Buffer.from("x".repeat(100_000) + "y".repeat(100_000));
	const sha = createHash("sha256").update(body).digest("hex");

	/** Serves `body` with Range support and records the Range headers it saw. */
	const serve = async () => {
		const ranges: (string | undefined)[] = [];
		const server = createServer((req, res) => {
			ranges.push(req.headers.range);
			const from = Number(
				/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0,
			);
			res.writeHead(from > 0 ? 206 : 200, {
				"content-length": String(body.length - from),
				"accept-ranges": "bytes",
			});
			res.end(body.subarray(from));
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/pack.zip`;
		return {
			url,
			ranges,
			close: () => new Promise((resolve) => server.close(resolve)),
		};
	};

	it("resumes a partial download with Range and stores it under its sha256", async () => {
		const { url, ranges, close } = await serve();
		try {
			const cache = await temp("cache");
			const partial = join(cache, "packs", "partial");
			await mkdir(partial, { recursive: true });
			await writeFile(
				join(
					partial,
					`${createHash("sha256").update(url).digest("hex").slice(0, 16)}.part`,
				),
				body.subarray(0, 70_000),
			);
			const fetched = await fetchPack(
				{ url, size: body.length, sha256: sha },
				cache,
				() => {},
			);
			expect(ranges).toEqual(["bytes=70000-"]);
			expect(fetched).toMatchObject({ sha256: sha, size: body.length });
			expect((await readFile(fetched.path)).equals(body)).toBe(true);
			const again = await fetchPack(
				{ url, size: body.length, sha256: sha },
				cache,
				() => {},
			);
			expect(again.path).toBe(fetched.path);
			expect(ranges.length).toBe(1);
		} finally {
			await close();
		}
	});

	it("names both hashes when the upstream file changed", async () => {
		const { url, close } = await serve();
		try {
			const recorded = "0".repeat(64);
			await expect(
				fetchPack(
					{ url, size: null, sha256: recorded },
					await temp("cache"),
					() => {},
				),
			).rejects.toThrow(PackChangedError);
			await expect(
				fetchPack(
					{ url, size: null, sha256: recorded },
					await temp("cache"),
					() => {},
				),
			).rejects.toThrow(new RegExp(`${sha}.*${recorded}`));
		} finally {
			await close();
		}
	});
});
