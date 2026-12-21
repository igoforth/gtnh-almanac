import { createWriteStream } from "node:fs";
import {
	copyFile,
	mkdir,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import type { DisabledMod, Jdk } from "@gtnh-almanac/catalog";
import type { Log } from "./fetch.ts";
import { LIMITS } from "./limits.ts";
import { ACCOUNT_NAME, offlineUuid } from "./shape/client.ts";
import { disableMods } from "./shape/mods.ts";
import { EULA, serverJvmFlags, serverProperties } from "./shape/server.ts";
import {
	crashed,
	type Game,
	launch,
	stopGame,
	waitForMarker,
} from "./supervise.ts";

/**
 * The java line of the pack's own `startserver-java9.sh`: its argument file, jar, properties and program arguments.
 * `jar` is null when the argument file itself ends in `-jar <jar>`, as in 2.4.0–2.5.1.
 */
export interface StartLine {
	properties: string[];
	argFiles: string[];
	jar: string | null;
	args: string[];
}

export function parseStartScript(script: string): StartLine {
	const line = script
		.split("\n")
		.find((l) => /^\s*java\s/.test(l) && /\s(-jar\s|@)/.test(l));
	if (line === undefined)
		throw new Error(
			"the start script has no `java … -jar …` or `java … @<file> …` line",
		);
	const words = line.trim().split(/\s+/).slice(1);
	const jarAt = words.indexOf("-jar");
	const jar = jarAt < 0 ? null : words[jarAt + 1];
	if (jar === undefined) throw new Error("the start script's -jar has no jar");
	const argsAt =
		jarAt < 0 ? words.findLastIndex((w) => w.startsWith("@")) + 1 : jarAt + 2;
	const before = words.slice(0, jarAt < 0 ? argsAt : jarAt);
	return {
		properties: before.filter((w) => w.startsWith("-D")),
		argFiles: before.filter((w) => w.startsWith("@")),
		jar,
		args: words.slice(argsAt),
	};
}

export const freePort = () =>
	new Promise<number>((resolve, reject) => {
		const server = createServer();
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			server.close(() =>
				typeof address === "object" && address !== null
					? resolve(address.port)
					: reject(new Error("no port")),
			);
		});
	});

/**
 * Forge's `usernamecache.json` with the client's account in it, as a server that account has joined before keeps
 * it. Hodgepodge before 2.7.0 refuses an offline login by any name the cache lacks, and a fresh server's is empty.
 * It decides only whether the login succeeds: the UUID is the one an offline server gives the account anyway, so
 * it stays out of `shape/` and of the game key.
 */
export function usernameCache(): string {
	const uuid = offlineUuid(ACCOUNT_NAME).replace(
		/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
		"$1-$2-$3-$4-$5",
	);
	return `${JSON.stringify({ [uuid]: ACCOUNT_NAME }, null, 2)}\n`;
}

export interface ServerOptions {
	root: string;
	java: string;
	jdk: Jdk;
	exporterJar: string;
	/** The exporter's output directory: `<raw>/server`. */
	out: string;
	release: string;
	exporterTree: string;
	disabled: readonly DisabledMod[];
	logPath: string;
	log: Log;
}

export interface ServerResult {
	status: "ok" | "failed";
	reason: string | null;
	port: number;
	disabledJars: string[];
	bootMs: number | null;
	exportMs: number | null;
	/** Peak resident set of the server JVM (VmHWM), in KiB. */
	peakRssKiB: number | null;
	exitCode: number | null;
	attempts: number;
}

/** Puts the exporter jar in `mods/`, replacing any other copy of it. */
export async function installExporter(
	modsDir: string,
	jar: string,
): Promise<void> {
	for (const f of await readdir(modsDir))
		if (/^gtnhalmanac/i.test(f)) await rm(join(modsDir, f));
	await copyFile(jar, join(modsDir, basename(jar)));
}

/** A server that reached `done` and stays up for the client (DESIGN §3, §11.3 step 4). */
export interface RunningServer {
	result: ServerResult;
	/** Why the server can no longer serve a client, or null while it runs. */
	lost(): string | null;
	/** `stop` on stdin, then SIGKILL to the process group after the stop limit; closes the log. */
	stop(): Promise<void>;
}

/**
 * Boots the pack's dedicated server with the exporter and waits for `ready` and then `done` (server collectors)
 * (DESIGN §11.3, §11.5). On success the server keeps running until `stop()`; on failure it is already stopped.
 * The JVM runs in its own process group, so a timeout kills all of it. A crash with exit 134/137 or an
 * OutOfMemoryError gets one restart.
 */
export async function startServer(o: ServerOptions): Promise<RunningServer> {
	const start = parseStartScript(
		await readFile(join(o.root, "startserver-java9.sh"), "utf8"),
	);
	const port = await freePort();
	await writeFile(join(o.root, "eula.txt"), EULA);
	await writeFile(join(o.root, "server.properties"), serverProperties(port));
	await writeFile(join(o.root, "usernamecache.json"), usernameCache());
	await rm(join(o.root, "world"), { recursive: true, force: true });
	const disabledJars = await disableMods(join(o.root, "mods"), o.disabled);
	await installExporter(join(o.root, "mods"), o.exporterJar);

	const args = [
		...serverJvmFlags(o.jdk),
		...start.properties,
		`-Dalmanac.out=${o.out}`,
		`-Dalmanac.release=${o.release}`,
		`-Dalmanac.exporterTree=${o.exporterTree}`,
		...start.argFiles,
		...(start.jar === null ? [] : ["-jar", start.jar]),
		...start.args,
	];
	await mkdir(dirname(o.logPath), { recursive: true });
	const logFile = createWriteStream(o.logPath, { flags: "w" });
	const result: ServerResult = {
		status: "failed",
		reason: null,
		port,
		disabledJars,
		bootMs: null,
		exportMs: null,
		peakRssKiB: null,
		exitCode: null,
		attempts: 0,
	};
	const closeLog = () =>
		new Promise<void>((resolve) => logFile.end(() => resolve()));

	let game: Game | null = null;
	try {
		for (let attempt = 1; attempt <= 2; attempt++) {
			result.attempts = attempt;
			await rm(o.out, { recursive: true, force: true });
			await mkdir(o.out, { recursive: true });
			o.log(`  starting the server on port ${port}`);
			const started = Date.now();
			const current = launch({
				command: o.java,
				args,
				cwd: o.root,
				log: logFile,
			});
			const failed = async (reason: string) => {
				result.reason = reason;
				const before = current.exited();
				result.exitCode = await stopServer(current);
				result.peakRssKiB = maxRss(result.peakRssKiB, current);
				return crashed(current, before);
			};
			const notReady = await waitForMarker(
				current,
				o.out,
				"ready",
				LIMITS.serverReady,
				"server",
			);
			if (notReady !== null) {
				if (!(await failed(notReady)) || attempt === 2) break;
				o.log(`  server crashed (${result.reason}); restarting once`);
				continue;
			}
			result.bootMs = Date.now() - started;
			o.log(
				`  server ready after ${(result.bootMs / 1000).toFixed(0)} s; collectors running`,
			);
			const notDone = await waitForMarker(
				current,
				o.out,
				"done",
				LIMITS.serverDone,
				"server",
			);
			if (notDone !== null) {
				if (!(await failed(notDone)) || attempt === 2) break;
				o.log(`  server crashed (${result.reason}); restarting once`);
				continue;
			}
			result.exportMs = Date.now() - started - result.bootMs;
			o.log(
				`  server collectors done after ${(result.exportMs / 1000).toFixed(0)} s`,
			);
			result.status = "ok";
			result.reason = null;
			game = current;
			break;
		}
	} catch (error) {
		await closeLog();
		throw error;
	}
	if (game === null) await closeLog();

	const running = game;
	return {
		result,
		lost: () => {
			if (running === null) return "the server is not running";
			const exited = running.exited();
			return exited === undefined
				? null
				: `the server exited with ${exited} while the client ran`;
		},
		stop: async () => {
			if (running === null) return;
			o.log("  stopping the server");
			result.exitCode = await stopServer(running);
			result.peakRssKiB = maxRss(result.peakRssKiB, running);
			await closeLog();
		},
	};
}

const maxRss = (known: number | null, game: Game) => {
	const peak = game.peakRssKiB();
	return peak === null ? known : Math.max(known ?? 0, peak);
};

/** `stop` on stdin, then SIGKILL to the process group after the stop limit. */
function stopServer(game: Game): Promise<number | null> {
	game.send("stop");
	return stopGame(game, LIMITS.serverStop);
}
