import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import {
	access,
	copyFile,
	mkdir,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import type { DisabledMod, Jdk } from "@gtnh-almanac/catalog";
import type { Log } from "./fetch.ts";
import { FAIL_FAST, LIMITS, OUT_OF_MEMORY } from "./limits.ts";
import { disableMods } from "./shape/mods.ts";
import { EULA, serverJvmFlags, serverProperties } from "./shape/server.ts";

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The java line of the pack's own `startserver-java9.sh`: its argument file, jar, properties and program arguments. */
export interface StartLine {
	properties: string[];
	argFiles: string[];
	jar: string;
	args: string[];
}

export function parseStartScript(script: string): StartLine {
	const line = script
		.split("\n")
		.find((l) => /^\s*java\s/.test(l) && l.includes(" -jar "));
	if (line === undefined)
		throw new Error("the start script has no `java … -jar …` line");
	const words = line.trim().split(/\s+/).slice(1);
	const jarAt = words.indexOf("-jar");
	const jar = words[jarAt + 1];
	if (jar === undefined) throw new Error("the start script's -jar has no jar");
	const before = words.slice(0, jarAt);
	return {
		properties: before.filter((w) => w.startsWith("-D")),
		argFiles: before.filter((w) => w.startsWith("@")),
		jar,
		args: words.slice(jarAt + 2),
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
async function installExporter(modsDir: string, jar: string): Promise<void> {
	for (const f of await readdir(modsDir))
		if (/^gtnhalmanac/i.test(f)) await rm(join(modsDir, f));
	await copyFile(jar, join(modsDir, basename(jar)));
}

async function peakRss(pid: number): Promise<number | null> {
	const status = await readFile(`/proc/${pid}/status`, "utf8").catch(
		() => null,
	);
	const match = status?.match(/^VmHWM:\s+(\d+) kB/m);
	return match ? Number(match[1]) : null;
}

/**
 * Boots the pack's dedicated server with the exporter, waits for `ready` and then `done` (server collectors),
 * and stops it (DESIGN §11.3, §11.5). The JVM runs in its own process group so a timeout kills all of it.
 * A crash with exit 134/137 or an OutOfMemoryError gets one restart.
 */
export async function runServer(o: ServerOptions): Promise<ServerResult> {
	const start = parseStartScript(
		await readFile(join(o.root, "startserver-java9.sh"), "utf8"),
	);
	const port = await freePort();
	await writeFile(join(o.root, "eula.txt"), EULA);
	await writeFile(join(o.root, "server.properties"), serverProperties(port));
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
		"-jar",
		start.jar,
		...start.args,
	];
	await mkdir(join(o.logPath, ".."), { recursive: true });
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

	try {
		for (let attempt = 1; attempt <= 2; attempt++) {
			result.attempts = attempt;
			await rm(o.out, { recursive: true, force: true });
			await mkdir(o.out, { recursive: true });
			const outcome = await attemptRun(o, args, logFile, result);
			if (outcome === "ok") {
				result.status = "ok";
				result.reason = null;
				break;
			}
			if (outcome !== "retry" || attempt === 2) break;
			o.log(`  server crashed (${result.reason}); restarting once`);
		}
	} finally {
		await new Promise((resolve) => logFile.end(resolve));
	}
	return result;
}

async function attemptRun(
	o: ServerOptions,
	args: string[],
	logFile: NodeJS.WritableStream,
	result: ServerResult,
): Promise<"ok" | "retry" | "failed"> {
	const started = Date.now();
	o.log(`  starting the server on port ${result.port}`);
	const child = spawn(o.java, args, {
		cwd: o.root,
		detached: true,
		stdio: ["pipe", "pipe", "pipe"],
	});
	let exited: number | null | undefined;
	let fatal: string | null = null;
	let oom = false;
	const exit = new Promise<number | null>((resolve) =>
		child.on("exit", (code, signal) =>
			resolve(
				code ??
					(signal === "SIGKILL" ? 137 : signal === "SIGABRT" ? 134 : null),
			),
		),
	);
	void exit.then((code) => {
		exited = code;
	});
	for (const stream of [child.stdout, child.stderr]) {
		createInterface({ input: stream }).on("line", (line) => {
			logFile.write(`${line}\n`);
			if (fatal === null && FAIL_FAST.some((p) => p.test(line)))
				fatal = line.trim();
			if (OUT_OF_MEMORY.test(line)) oom = true;
		});
	}
	const sample = setInterval(async () => {
		const rss = child.pid === undefined ? null : await peakRss(child.pid);
		if (rss !== null) result.peakRssKiB = Math.max(result.peakRssKiB ?? 0, rss);
	}, 5_000);

	const waitFor = async (
		file: string,
		limit: number,
	): Promise<string | null> => {
		const deadline = Date.now() + limit;
		while (Date.now() < deadline) {
			if (await exists(join(o.out, file))) return null;
			if (fatal !== null) return `fail-fast: ${fatal}`;
			if (exited !== undefined)
				return `the server exited with ${exited} before ${file}`;
			await sleep(2_000);
		}
		return `no ${file} within ${limit / 60_000} min`;
	};

	try {
		const notReady = await waitFor("ready", LIMITS.serverReady);
		if (notReady !== null) {
			result.reason = notReady;
			return await settle(child, exit, result, oom);
		}
		result.bootMs = Date.now() - started;
		o.log(
			`  server ready after ${(result.bootMs / 1000).toFixed(0)} s; collectors running`,
		);
		const notDone = await waitFor("done", LIMITS.serverDone);
		if (notDone !== null) {
			result.reason = notDone;
			return await settle(child, exit, result, oom);
		}
		result.exportMs = Date.now() - started - result.bootMs;
		o.log(
			`  server collectors done after ${(result.exportMs / 1000).toFixed(0)} s; stopping`,
		);
		result.exitCode = await stop(child, exit);
		return "ok";
	} finally {
		clearInterval(sample);
	}
}

/** Kills a failed attempt and says whether it earns the one restart. */
async function settle(
	child: ChildProcess,
	exit: Promise<number | null>,
	result: ServerResult,
	oom: boolean,
): Promise<"retry" | "failed"> {
	result.exitCode = await stop(child, exit);
	return result.exitCode === 134 || result.exitCode === 137 || oom
		? "retry"
		: "failed";
}

/** `stop` on stdin, then SIGKILL to the process group after the stop limit. */
async function stop(
	child: ChildProcess,
	exit: Promise<number | null>,
): Promise<number | null> {
	if (child.exitCode === null && child.signalCode === null)
		child.stdin?.write("stop\n");
	const timeout = sleep(LIMITS.serverStop).then(() => "timeout" as const);
	const first = await Promise.race([exit, timeout]);
	if (first !== "timeout") return first;
	if (child.pid !== undefined) {
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {
			// already gone
		}
	}
	return exit;
}
