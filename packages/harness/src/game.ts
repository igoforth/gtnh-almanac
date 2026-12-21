import { execFile } from "node:child_process";
import { readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { Overrides, Release } from "@gtnh-almanac/catalog";
import { fetchPack, type Log, type Mirror } from "./fetch.ts";
import { resolveJava } from "./jdk.ts";
import { cacheDir, workDir } from "./paths.ts";
import { runServer, type ServerResult } from "./server.ts";
import { findRoot, unpack } from "./unpack.ts";

const run = promisify(execFile);

/** `tree(p)`: the git tree hash of a path at HEAD (DESIGN §10); it works in a shallow checkout. */
export async function gitTree(path: string): Promise<string> {
	const { stdout } = await run("git", ["rev-parse", `HEAD:${path}`]);
	return stdout.trim();
}

/** The built exporter jar: `exporter/build/libs/*.jar`, without the dev, sources and api jars. */
export async function findExporterJar(
	dir = join("exporter", "build", "libs"),
): Promise<string> {
	const jars = (await readdir(dir).catch(() => [])).filter(
		(f) => f.endsWith(".jar") && !/-(dev|sources|api|javadoc)\.jar$/.test(f),
	);
	if (jars.length !== 1)
		throw new Error(
			`expected one exporter jar in ${dir}, found ${jars.length}; run (cd exporter && ./gradlew build)`,
		);
	return resolve(dir, jars[0] as string);
}

export interface PreparedSide {
	root: string;
	sha256: string;
	size: number;
}

/** Fetches and unpacks one side's pack into `$ALMANAC_WORK/<release>/<side>` (DESIGN §11.1). */
export async function prepareSide(
	release: Release,
	side: "server" | "client",
	log: Log,
	mirror?: Mirror,
): Promise<PreparedSide> {
	const pack = await fetchPack(release[side], cacheDir(), log, mirror);
	const dest = join(workDir(), release.id, side);
	if (await unpack(pack.path, pack.sha256, dest))
		log(`  unpacked ${side} into ${dest}`);
	const marker = side === "server" ? "startserver-java9.sh" : "mmc-pack.json";
	const root = await findRoot(dest, marker);
	if (root === null)
		throw new Error(`${release.id} ${side}: no ${marker} in the unpacked pack`);
	return { root, sha256: pack.sha256, size: pack.size };
}

export interface GameOptions {
	release: Release;
	overrides: Overrides;
	/** The raw directory for this run; the server writes `<raw>/server`. */
	rawDir: string;
	logsDir: string;
	exporterJar: string;
	log: Log;
	/** Packs from the store's mirror before upstream (DESIGN §11.1). */
	mirror?: Mirror;
}

export interface GameReport {
	release: string;
	jdk: number;
	server: PreparedSide & ServerResult;
	exporterTree: string;
}

/** The game stage for the server side (M3): boot, run the server collectors, stop. */
export async function runGame(o: GameOptions): Promise<GameReport> {
	const server = await prepareSide(o.release, "server", o.log, o.mirror);
	const java = await resolveJava(o.release.jdk, cacheDir(), o.log);
	const exporterTree = await gitTree("exporter/src/main").catch(
		() => "uncommitted",
	);
	const result = await runServer({
		root: server.root,
		java,
		jdk: o.release.jdk,
		exporterJar: o.exporterJar,
		out: resolve(o.rawDir, "server"),
		release: o.release.id,
		exporterTree,
		disabled: o.overrides.disableMods,
		logPath: join(o.logsDir, "server.log"),
		log: o.log,
	});
	const report: GameReport = {
		release: o.release.id,
		jdk: o.release.jdk,
		server: { ...server, ...result },
		exporterTree,
	};
	await writeFile(
		join(o.logsDir, "game.json"),
		`${JSON.stringify(report, null, 2)}\n`,
	);
	return report;
}
