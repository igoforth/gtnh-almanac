import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clientArgs, displayCommand, launchArgs } from "../src/client.ts";
import {
	compareVersions,
	gameArguments,
	type Patch,
	type Platform,
	readInstance,
	resolveLaunch,
	resolveLibrary,
} from "../src/prism.ts";
import { fetchVerified, type Runtime } from "../src/runtime.ts";
import {
	clientOptions,
	mergeOptions,
	offlineUuid,
} from "../src/shape/client.ts";
import { DISABLED_DIR, disableMods } from "../src/shape/mods.ts";
import {
	groupPeakRss,
	launch,
	stopGame,
	waitForMarker,
} from "../src/supervise.ts";

const temp = (prefix: string) => mkdtemp(join(tmpdir(), `almanac-${prefix}-`));
const linux: Platform = { system: "linux", arch: "x86_64" };
const arm: Platform = { system: "linux", arch: "arm64" };
const lib = (name: string, extra: object = {}) => ({
	name,
	downloads: {
		artifact: {
			url: `https://libraries.example/${name.replaceAll(":", "/")}.jar`,
			sha1: "0".repeat(40),
			size: 1,
		},
	},
	...extra,
});

/** A synthetic Prism instance shaped like the 2.9.3 client zip: five components, one listed without a patch file. */
async function instance(): Promise<string> {
	const root = await temp("instance");
	await mkdir(join(root, "patches"));
	await writeFile(
		join(root, "mmc-pack.json"),
		JSON.stringify({
			formatVersion: 1,
			components: [
				{ uid: "org.lwjgl3", version: "3.4.3" },
				{ uid: "net.minecraft", version: "1.7.10" },
				{ uid: "com.example.disabled", version: "1", disabled: true },
				{ uid: "me.eigenraven.lwjgl3ify.forgepatches", version: "3.1.0" },
				{ uid: "net.minecraftforge", version: "10.13.4.1614" },
				{ uid: "me.eigenraven.lwjgl3ify.launchargs", version: "3.1.0" },
			],
		}),
	);
	const patches: Record<string, Patch> = {
		"org.lwjgl3": {
			libraries: [
				lib("org.lwjgl:lwjgl:3.4.3"),
				lib("org.lwjgl:lwjgl-natives-linux:3.4.3", {
					rules: [{ action: "allow", os: { name: "linux" } }],
				}),
				lib("org.lwjgl:lwjgl-natives-linux-arm64:3.4.3", {
					rules: [{ action: "allow", os: { name: "linux-arm64" } }],
				}),
				lib("org.lwjgl:lwjgl-natives-windows:3.4.3", {
					rules: [{ action: "allow", os: { name: "windows" } }],
				}),
			],
		},
		"net.minecraft": {
			mainClass: "net.minecraft.client.main.Main",
			minecraftArguments:
				"--username ${auth_player_name} --version ${version_name} --gameDir ${game_directory} --assetsDir ${assets_root} --assetIndex ${assets_index_name} --uuid ${auth_uuid} --accessToken ${auth_access_token} --userProperties ${user_properties} --userType ${user_type}",
			mainJar: {
				name: "com.mojang:minecraft:1.7.10:client",
				downloads: {
					artifact: {
						url: "https://launcher.example/client.jar",
						sha1: "e80d9b3bf5085002218d4be59e668bac718abbc6",
						size: 5256245,
					},
				},
			},
			assetIndex: {
				id: "1.7.10",
				url: "https://meta.example/1.7.10.json",
				sha1: "1863782e33ce7b584fc45b037325a1964e095d3e",
			},
			libraries: [
				lib("com.google.guava:guava:15.0"),
				lib("net.sf.jopt-simple:jopt-simple:4.5"),
				{
					name: "tv.twitch:twitch-platform:5.16",
					natives: {
						linux: "natives-linux",
						windows: "natives-windows-${arch}",
					},
					rules: [
						{ action: "allow" },
						{ action: "disallow", os: { name: "linux" } },
					],
				},
				{
					name: "net.java.jinput:jinput-platform:2.0.5",
					natives: {
						linux: "natives-linux",
						"linux-arm64": "natives-linux-arm64",
					},
					extract: { exclude: ["META-INF/"] },
					downloads: {
						classifiers: {
							"natives-linux": {
								url: "https://libraries.example/jinput-natives-linux.jar",
								sha1: "1".repeat(40),
								size: 2,
							},
							"natives-linux-arm64": {
								url: "https://libraries.example/jinput-natives-linux-arm64.jar",
								sha1: "2".repeat(40),
								size: 3,
							},
						},
					},
				},
			],
		},
		"me.eigenraven.lwjgl3ify.forgepatches": {
			"+jvmArgs": [
				"-Djava.system.class.loader=com.gtnewhorizons.retrofuturabootstrap.RfbSystemClassLoader",
				"--add-opens",
				"java.base/java.lang=ALL-UNNAMED",
			],
			libraries: [
				{
					name: "com.github.GTNewHorizons:lwjgl3ify:3.1.0:forgePatches",
					"MMC-hint": "local",
				},
			],
		},
		"me.eigenraven.lwjgl3ify.launchargs": {
			mainClass:
				"com.gtnewhorizons.retrofuturabootstrap.MainStartOnFirstThread",
		},
	};
	for (const [uid, patch] of Object.entries(patches))
		await writeFile(
			join(root, "patches", `${uid}.json`),
			JSON.stringify(patch),
		);
	return root;
}

/** Forge, as a meta server would serve it for a component without a patch file. */
const forge: Patch = {
	mainClass: "com.gtnewhorizons.retrofuturabootstrap.Main",
	"+tweakers": ["cpw.mods.fml.common.launcher.FMLTweaker"],
	libraries: [
		lib("com.google.guava:guava:17.0"),
		{ name: "lzma:lzma:0.0.1", url: "https://forge.example/maven" },
	],
};

describe("the Prism instance", () => {
	it("applies components in mmc-pack.json order, skipping disabled ones", async () => {
		const loaded: string[] = [];
		const components = await readInstance(await instance(), async (uid) => {
			loaded.push(uid);
			return forge;
		});
		expect(components.map((c) => c.uid)).toEqual([
			"org.lwjgl3",
			"net.minecraft",
			"me.eigenraven.lwjgl3ify.forgepatches",
			"net.minecraftforge",
			"me.eigenraven.lwjgl3ify.launchargs",
		]);
		expect(loaded).toEqual(["net.minecraftforge"]);

		const spec = resolveLaunch(components, linux, ["https://a.example/"]);
		expect(spec.mainClass).toBe(
			"com.gtnewhorizons.retrofuturabootstrap.MainStartOnFirstThread",
		);
		expect(spec.minecraftVersion).toBe("1.7.10");
		expect(spec.tweakers).toEqual(["cpw.mods.fml.common.launcher.FMLTweaker"]);
		expect(spec.jvmArgs).toEqual([
			"-Djava.system.class.loader=com.gtnewhorizons.retrofuturabootstrap.RfbSystemClassLoader",
			"--add-opens",
			"java.base/java.lang=ALL-UNNAMED",
		]);
		// Guava 17 from Forge takes Guava 15's place; Windows natives and the Twitch natives stay out.
		expect(spec.libraries.map((l) => l.name)).toEqual([
			"org.lwjgl:lwjgl:3.4.3",
			"org.lwjgl:lwjgl-natives-linux:3.4.3",
			"com.google.guava:guava:17.0",
			"net.sf.jopt-simple:jopt-simple:4.5",
			"com.github.GTNewHorizons:lwjgl3ify:3.1.0:forgePatches",
			"lzma:lzma:0.0.1",
		]);
		expect(spec.mainJar?.path).toBe(
			"com/mojang/minecraft/1.7.10/minecraft-1.7.10-client.jar",
		);
		expect(spec.assetIndex?.id).toBe("1.7.10");
	});

	it("resolves library locations: pack-local, the patch URL, a Maven base, then the fallback hosts", async () => {
		const spec = resolveLaunch(
			await readInstance(await instance(), async () => forge),
			linux,
			["https://a.example/", "https://b.example"],
		);
		const byName = new Map(spec.libraries.map((l) => [l.name, l]));
		expect(
			byName.get("com.github.GTNewHorizons:lwjgl3ify:3.1.0:forgePatches"),
		).toMatchObject({
			local: true,
			path: "lwjgl3ify-3.1.0-forgePatches.jar",
			urls: [],
		});
		expect(byName.get("lzma:lzma:0.0.1")).toMatchObject({
			path: "lzma/lzma/0.0.1/lzma-0.0.1.jar",
			sha1: null,
			urls: [
				"https://forge.example/maven/lzma/lzma/0.0.1/lzma-0.0.1.jar",
				"https://a.example/lzma/lzma/0.0.1/lzma-0.0.1.jar",
				"https://b.example/lzma/lzma/0.0.1/lzma-0.0.1.jar",
			],
		});
		expect(byName.get("com.google.guava:guava:17.0")).toMatchObject({
			path: "com/google/guava/guava/17.0/guava-17.0.jar",
			sha1: "0".repeat(40),
			urls: [
				"https://libraries.example/com.google.guava/guava/17.0.jar",
				"https://a.example/com/google/guava/guava/17.0/guava-17.0.jar",
				"https://b.example/com/google/guava/guava/17.0/guava-17.0.jar",
			],
		});
		expect(spec.mainJar?.urls).toEqual(["https://launcher.example/client.jar"]);
	});

	it("selects the natives of the platform", async () => {
		const components = await readInstance(await instance(), async () => forge);
		const x64 = resolveLaunch(components, linux, []);
		expect(x64.natives).toEqual([
			expect.objectContaining({
				name: "net.java.jinput:jinput-platform:2.0.5",
				path: "net/java/jinput/jinput-platform/2.0.5/jinput-platform-2.0.5-natives-linux.jar",
				sha1: "1".repeat(40),
				exclude: ["META-INF/"],
			}),
		]);
		const arm64 = resolveLaunch(components, arm, []);
		expect(arm64.natives.map((n) => n.path)).toEqual([
			"net/java/jinput/jinput-platform/2.0.5/jinput-platform-2.0.5-natives-linux-arm64.jar",
		]);
		expect(arm64.libraries.map((l) => l.name)).toContain(
			"org.lwjgl:lwjgl-natives-linux-arm64:3.4.3",
		);
		expect(arm64.libraries.map((l) => l.name)).not.toContain(
			"org.lwjgl:lwjgl-natives-linux:3.4.3",
		);
	});

	it("refuses a component it cannot find", async () => {
		await expect(readInstance(await instance())).rejects.toThrow(
			/no patches\/net\.minecraftforge\.json/,
		);
	});

	it("falls back to a GitHub release asset, last, for the libraries that need one", () => {
		const url = "http://dead.example/public/";
		const path =
			"com/github/GTNewHorizons/lwjgl3ify/1.5.7/lwjgl3ify-1.5.7-forgePatches.jar";
		expect(
			resolveLibrary(
				{
					name: "com.github.GTNewHorizons:lwjgl3ify:1.5.7:forgePatches",
					url,
				},
				linux,
				["https://a.example"],
			).urls,
		).toEqual([
			`${url}${path}`,
			`https://a.example/${path}`,
			"https://github.com/GTNewHorizons/lwjgl3ify/releases/download/1.5.7/lwjgl3ify-1.5.7-forgePatches.jar",
		]);
		expect(
			resolveLibrary({ name: "net.minecraft:launchwrapper:1.15" }, linux, [])
				.urls,
		).toEqual([
			"https://github.com/GTNewHorizons/LegacyLauncher/releases/download/1.15/launchwrapper-1.15.jar",
		]);
		expect(resolveLibrary({ name: "lzma:lzma:0.0.1" }, linux, []).urls).toEqual(
			[],
		);
	});

	it("orders versions numerically", () => {
		expect(compareVersions("17.0", "15.0")).toBeGreaterThan(0);
		expect(compareVersions("2.0-beta9-fixed", "2.0-beta9")).toBeGreaterThan(0);
		expect(compareVersions("3.4.10", "3.4.9")).toBeGreaterThan(0);
		expect(compareVersions("1.0", "1.0")).toBe(0);
	});
});

describe("the client command line", () => {
	const runtime: Runtime = {
		classpath: ["/cache/libraries/a.jar", "/cache/libraries/client.jar"],
		nativeJars: [],
		assetsDir: "/cache/assets",
		assetIndex: "1.7.10",
	};

	it("assembles heap flags, patch JVM arguments, properties, classpath, main class and game arguments", async () => {
		const spec = resolveLaunch(
			await readInstance(await instance(), async () => forge),
			linux,
			[],
		);
		const gameDir = "/work/GT New Horizons 2.9.3/.minecraft";
		const args = clientArgs({
			spec,
			runtime,
			jdk: 25,
			gameDir,
			nativesDir: "/work/natives",
			properties: ["-Dalmanac.out=/raw/client"],
		});
		expect(args).toEqual([
			"-Xms2G",
			"-Xmx7G",
			"-XX:+UseCompactObjectHeaders",
			"-Djava.system.class.loader=com.gtnewhorizons.retrofuturabootstrap.RfbSystemClassLoader",
			"--add-opens",
			"java.base/java.lang=ALL-UNNAMED",
			"-Djava.library.path=/work/natives",
			"-Dorg.lwjgl.system.SharedLibraryExtractPath=/work/natives",
			"-Dalmanac.out=/raw/client",
			"-cp",
			"/cache/libraries/a.jar:/cache/libraries/client.jar",
			"com.gtnewhorizons.retrofuturabootstrap.MainStartOnFirstThread",
			"--username",
			"almanac",
			"--version",
			"1.7.10",
			"--gameDir",
			gameDir,
			"--assetsDir",
			"/cache/assets",
			"--assetIndex",
			"1.7.10",
			"--uuid",
			offlineUuid("almanac"),
			"--accessToken",
			"0",
			"--userProperties",
			"{}",
			"--userType",
			"legacy",
			"--tweakClass",
			"cpw.mods.fml.common.launcher.FMLTweaker",
			"--width",
			"854",
			"--height",
			"480",
		]);
		const cp = args.indexOf("-cp");
		const full = launchArgs(
			{
				options: {} as never,
				gameDir,
				jvm: args.slice(0, cp),
				main: args.slice(cp),
				disabledJars: [],
				prepareMs: 0,
			},
			"127.0.0.1:25599",
		);
		expect(full[cp]).toBe("-Dalmanac.join=127.0.0.1:25599");
		expect(full[cp + 1]).toBe("-cp");
	});

	it("leaves unknown tokens as they are", () => {
		expect(
			gameArguments(
				{ minecraftArguments: "--a ${known} --b ${unknown}", tweakers: [] },
				{ known: "x" },
			),
		).toEqual(["--a", "x", "--b", "${unknown}"]);
	});

	it("runs under xvfb-run with llvmpipe, or on ALMANAC_DISPLAY without it", () => {
		const env = { PATH: "/bin", WAYLAND_DISPLAY: "wayland-0" };
		const xvfb = displayCommand("/jdk/bin/java", ["-cp", "x", "Main"], {
			instanceRoot: "/inst",
			xvfbLog: "/logs/xvfb.log",
			xauth: "/tmp/x/Xauthority",
			env,
		});
		expect(xvfb.command).toBe("xvfb-run");
		expect(xvfb.args).toEqual([
			"-a",
			"-e",
			"/logs/xvfb.log",
			"-f",
			"/tmp/x/Xauthority",
			"-s",
			"-screen 0 1280x720x24",
			"/jdk/bin/java",
			"-cp",
			"x",
			"Main",
		]);
		expect(xvfb.env).toMatchObject({
			PATH: "/bin",
			LIBGL_ALWAYS_SOFTWARE: "1",
			GALLIUM_DRIVER: "llvmpipe",
			ALSOFT_DRIVERS: "null",
			XDG_DATA_HOME: "/inst/xdg-data",
		});
		expect(xvfb.env.WAYLAND_DISPLAY).toBeUndefined();
		expect(xvfb.display).toBe("xvfb");

		const desk = displayCommand("/jdk/bin/java", ["Main"], {
			instanceRoot: "/inst",
			xvfbLog: "/logs/xvfb.log",
			xauth: "/tmp/x/Xauthority",
			env: { ...env, ALMANAC_DISPLAY: ":1" },
		});
		expect(desk).toMatchObject({
			command: "/jdk/bin/java",
			args: ["Main"],
			display: ":1",
		});
		expect(desk.env).toMatchObject({ DISPLAY: ":1", ALSOFT_DRIVERS: "null" });
		expect(desk.env.LIBGL_ALWAYS_SOFTWARE).toBeUndefined();
	});
});

describe("the offline account", () => {
	it("derives the UUID an offline server gives the name (Java's UUID.nameUUIDFromBytes)", () => {
		// Both values computed with Temurin 25's UUID.nameUUIDFromBytes("OfflinePlayer:<name>").
		expect(offlineUuid("almanac")).toBe("97cd71daabc331aea8d20690af8ce541");
		expect(offlineUuid("Notch")).toBe("b50ad385829d3141a2167e7d7539ba7f");
	});
});

describe("options.txt", () => {
	it("writes the preset into a fresh file", () => {
		expect(mergeOptions(null, clientOptions("en_US"))).toBe(
			[
				"lang:en_US",
				"renderDistance:2",
				"soundCategory_master:0.0",
				"pauseOnLostFocus:false",
				"fullscreen:false",
				"maxFps:20",
				"snooperEnabled:false",
				"fboEnable:true",
				"",
			].join("\n"),
		);
	});

	it("replaces preset keys in place and keeps every other line", () => {
		const existing =
			"invertYMouse:false\nlang:zh_CN\nkey_key.attack:-100\nrenderDistance:12\n";
		expect(
			mergeOptions(existing, {
				lang: "en_US",
				renderDistance: "2",
				maxFps: "20",
			}),
		).toBe(
			"invertYMouse:false\nlang:en_US\nkey_key.attack:-100\nrenderDistance:2\nmaxFps:20\n",
		);
	});
});

describe("the client's mods", () => {
	it("brings back a jar an earlier run disabled once the list no longer names it", async () => {
		const mods = await temp("mods");
		for (const jar of ["Opis-1.4.12-mapless.jar", "CraftPresence-2.7.1.jar"])
			await writeFile(join(mods, jar), "");
		await disableMods(mods, [
			{ mod: "Opis", reason: "r" },
			{ mod: "CraftPresence", reason: "r" },
		]);
		const moved = await disableMods(mods, [{ mod: "Opis", reason: "r" }]);
		expect(moved).toEqual(["Opis-1.4.12-mapless.jar"]);
		expect((await readdir(mods)).filter((f) => f.endsWith(".jar"))).toEqual([
			"CraftPresence-2.7.1.jar",
		]);
		expect(await readdir(join(mods, DISABLED_DIR))).toEqual([
			"Opis-1.4.12-mapless.jar",
		]);
	});
});

describe("library downloads", () => {
	const good = Buffer.from("the right bytes");
	const sha1 = createHash("sha1").update(good).digest("hex");

	/** `/missing/` answers 404, `/wrong/` other bytes, `/flaky/` fails once with 503, `/limited/` always 429, `/good/` the library. */
	const serve = async () => {
		const requests: string[] = [];
		let flaky = 0;
		const server = createServer((req, res) => {
			requests.push(req.url ?? "");
			if (req.url?.startsWith("/missing/")) return res.writeHead(404).end();
			if (req.url?.startsWith("/wrong/")) return res.end("wrong bytes!!!!");
			if (req.url?.startsWith("/limited/"))
				return res.writeHead(429, { "retry-after": "30" }).end();
			if (req.url?.startsWith("/flaky/") && flaky++ === 0)
				return res.writeHead(503).end();
			res.end(good);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
		return {
			base,
			requests,
			close: () => new Promise((resolve) => server.close(resolve)),
		};
	};

	it("tries each URL in order until one serves bytes with the expected sha1", async () => {
		const { base, requests, close } = await serve();
		try {
			const dest = join(await temp("libs"), "g/a/1/a-1.jar");
			const used = await fetchVerified(
				[
					`${base}/missing/a-1.jar`,
					`${base}/wrong/a-1.jar`,
					`${base}/good/a-1.jar`,
				],
				dest,
				{ sha1, size: good.length },
			);
			expect(used).toBe(`${base}/good/a-1.jar`);
			expect(requests).toEqual([
				"/missing/a-1.jar",
				"/wrong/a-1.jar",
				"/good/a-1.jar",
			]);
			expect((await readFile(dest)).equals(good)).toBe(true);
			expect(await readdir(join(dest, ".."))).toEqual(["a-1.jar"]);

			expect(
				await fetchVerified([`${base}/good/a-1.jar`], dest, {
					sha1,
					size: good.length,
				}),
			).toBeNull();
			expect(requests).toHaveLength(3);
		} finally {
			await close();
		}
	});

	it("moves from a rate-limited host to the next one without waiting", async () => {
		const { base, requests, close } = await serve();
		try {
			const used = await fetchVerified(
				[`${base}/limited/a.jar`, `${base}/good/a.jar`],
				join(await temp("libs"), "a.jar"),
				{ sha1, size: null },
			);
			expect(used).toBe(`${base}/good/a.jar`);
			expect(requests).toEqual(["/limited/a.jar", "/good/a.jar"]);
		} finally {
			await close();
		}
	});

	it("looks on the other hosts under the path of the library's own URL", () => {
		const central =
			"org/lwjgl/lwjgl-jemalloc/3.4.3/lwjgl-jemalloc-3.4.3-natives-linux.jar";
		const { urls } = resolveLibrary(
			{
				name: "org.lwjgl:lwjgl-jemalloc-natives-linux:3.4.3",
				downloads: {
					artifact: {
						url: `https://repo1.maven.org/maven2/${central}`,
						sha1,
						size: good.length,
					},
				},
			},
			linux,
		);
		expect(urls.slice(0, 2)).toEqual([
			`https://repo1.maven.org/maven2/${central}`,
			`https://nexus.gtnewhorizons.com/repository/public/${central}`,
		]);
	});

	it("retries a server error on the same URL, and names every URL when none works", async () => {
		const { base, requests, close } = await serve();
		try {
			const dir = await temp("libs");
			expect(
				await fetchVerified([`${base}/flaky/b.jar`], join(dir, "b.jar"), {
					sha1,
					size: null,
				}),
			).toBe(`${base}/flaky/b.jar`);
			expect(requests).toEqual(["/flaky/b.jar", "/flaky/b.jar"]);

			await expect(
				fetchVerified(
					[`${base}/missing/c.jar`, `${base}/wrong/c.jar`],
					join(dir, "c.jar"),
					{ sha1, size: null },
				),
			).rejects.toThrow(/missing\/c\.jar: HTTP 404[\s\S]*wrong\/c\.jar: sha1/);
		} finally {
			await close();
		}
	});
});

describe("supervision", () => {
	it("sees a marker, then kills the whole process group", async () => {
		const dir = await temp("game");
		const game = launch({
			command: "sh",
			args: ["-c", `touch '${dir}/ready'; sleep 60 & wait`],
			cwd: dir,
			log: { write: () => true } as never,
		});
		expect(await waitForMarker(game, dir, "ready", 10_000, "game")).toBeNull();
		expect(await groupPeakRss(game.pid as number)).not.toBeNull();
		expect(await stopGame(game, 0)).toBe(137);
		// The backgrounded `sleep` was in the group too: nothing in it is alive.
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(await groupPeakRss(game.pid as number)).toBeNull();
	});

	it("fails fast on a crash report line", async () => {
		const dir = await temp("game");
		const game = launch({
			command: "sh",
			args: ["-c", "echo '---- Minecraft Crash Report ----'; sleep 60"],
			cwd: dir,
			log: { write: () => true } as never,
		});
		expect(await waitForMarker(game, dir, "ready", 10_000, "game")).toBe(
			"fail-fast: ---- Minecraft Crash Report ----",
		);
		await stopGame(game, 0);
	});
});
