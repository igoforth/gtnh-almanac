import { spawn } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import { constants } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { FAIL_FAST, OUT_OF_MEMORY } from "./limits.ts";

// Supervision shared by both sides (DESIGN §11.5): each game runs in its own process group, its output goes to a
// log file and is scanned for the fail-fast and out-of-memory patterns, and its peak RSS is sampled.

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);
export const sleep = (ms: number) =>
	new Promise((resolve) => setTimeout(resolve, ms));

/** Peak resident set (VmHWM, KiB) of the largest process in a process group, from `/proc`. */
export async function groupPeakRss(pgid: number): Promise<number | null> {
	let peak: number | null = null;
	for (const pid of await readdir("/proc").catch(() => [])) {
		if (!/^\d+$/.test(pid)) continue;
		const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => null);
		// Fields after the parenthesised command: state, ppid, pgrp, …
		const pgrp = stat?.slice(stat.lastIndexOf(")") + 2).split(" ")[2];
		if (pgrp !== String(pgid)) continue;
		const status = await readFile(`/proc/${pid}/status`, "utf8").catch(
			() => null,
		);
		const hwm = status?.match(/^VmHWM:\s+(\d+) kB/m);
		if (hwm) peak = Math.max(peak ?? 0, Number(hwm[1]));
	}
	return peak;
}

export interface Game {
	readonly pid: number | undefined;
	/** The exit code; a kill by a signal reads as 128 + its number. */
	readonly exit: Promise<number | null>;
	/** The exit code once the process has exited, `undefined` while it runs. */
	exited(): number | null | undefined;
	/** The first log line that matched a fail-fast pattern. */
	fatal(): string | null;
	oom(): boolean;
	peakRssKiB(): number | null;
	/** Writes a line to the game's stdin. */
	send(line: string): void;
	/** Signals the whole process group. */
	kill(signal: NodeJS.Signals): void;
}

export interface LaunchOptions {
	command: string;
	args: readonly string[];
	cwd: string;
	env?: NodeJS.ProcessEnv;
	log: NodeJS.WritableStream;
}

/** Spawns a game in its own process group (setsid) and supervises its output. */
export function launch(o: LaunchOptions): Game {
	const child = spawn(o.command, o.args, {
		cwd: o.cwd,
		env: o.env ?? process.env,
		detached: true,
		stdio: ["pipe", "pipe", "pipe"],
	});
	let exited: number | null | undefined;
	let fatal: string | null = null;
	let oom = false;
	let peak: number | null = null;
	const exit = new Promise<number | null>((resolve) => {
		child.on("error", (error) => {
			o.log.write(`${o.command}: ${error.message}\n`);
			resolve(127);
		});
		// A signal reads as 128 + its number, as a shell reports it: SIGKILL 137, SIGABRT 134, SIGTERM 143.
		child.on("exit", (code, signal) =>
			resolve(
				code ??
					(signal === null ? null : 128 + (constants.signals[signal] ?? 0)),
			),
		);
	});
	const sample = setInterval(async () => {
		if (child.pid === undefined) return;
		const rss = await groupPeakRss(child.pid);
		if (rss !== null) peak = Math.max(peak ?? 0, rss);
	}, 5_000);
	void exit.then((code) => {
		exited = code;
		clearInterval(sample);
	});
	child.stdin?.on("error", () => {});
	for (const stream of [child.stdout, child.stderr]) {
		createInterface({ input: stream }).on("line", (line) => {
			o.log.write(`${line}\n`);
			if (fatal === null && FAIL_FAST.some((p) => p.test(line)))
				fatal = line.trim();
			if (OUT_OF_MEMORY.test(line)) oom = true;
		});
	}
	return {
		pid: child.pid,
		exit,
		exited: () => exited,
		fatal: () => fatal,
		oom: () => oom,
		peakRssKiB: () => peak,
		send: (line) => {
			if (exited === undefined) child.stdin?.write(`${line}\n`);
		},
		kill: (signal) => {
			if (child.pid === undefined || exited !== undefined) return;
			try {
				process.kill(-child.pid, signal);
			} catch {
				// already gone
			}
		},
	};
}

/**
 * Waits for a marker file the exporter writes. Returns null when it appears, or why it did not: a fail-fast line,
 * an early exit, the limit, or whatever `lost` reports (the server going away under the client).
 */
export async function waitForMarker(
	game: Game,
	dir: string,
	file: string,
	limit: number,
	who: string,
	lost: () => string | null = () => null,
): Promise<string | null> {
	const deadline = Date.now() + limit;
	while (Date.now() < deadline) {
		if (await exists(join(dir, file))) return null;
		const fatal = game.fatal();
		if (fatal !== null) return `fail-fast: ${fatal}`;
		const exited = game.exited();
		if (exited !== undefined)
			return `the ${who} exited with ${exited} before ${file}`;
		const gone = lost();
		if (gone !== null) return gone;
		await sleep(2_000);
	}
	return `no ${file} within ${limit / 60_000} min`;
}

/** Whether `promise` settles within `ms`; the timer does not outlive it. */
export async function within(
	promise: Promise<unknown>,
	ms: number,
): Promise<boolean> {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<false>((resolve) => {
		timer = setTimeout(() => resolve(false), ms);
	});
	try {
		return await Promise.race([promise.then(() => true), timeout]);
	} finally {
		clearTimeout(timer);
	}
}

/** Waits up to `grace` for the game to exit, then SIGKILLs its process group. Returns the exit code. */
export async function stopGame(
	game: Game,
	grace: number,
): Promise<number | null> {
	if (!(await within(game.exit, grace))) game.kill("SIGKILL");
	return game.exit;
}

/**
 * Whether a failed attempt earns the one restart (DESIGN §11.5): the game had already died with 134 or 137 by itself,
 * or logged an OutOfMemoryError. A game the harness killed after a timeout or a fail-fast line is not retried.
 */
export function crashed(
	game: Game,
	exitedBeforeStop: number | null | undefined,
) {
	return exitedBeforeStop === 134 || exitedBeforeStop === 137 || game.oom();
}
