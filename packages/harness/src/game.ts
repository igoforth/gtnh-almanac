import { execFile } from "node:child_process";
import { readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { Overrides, Release } from "@gtnh-almanac/catalog";
import { type ClientResult, prepareClient, runClient } from "./client.ts";
import { fetchPack, type Log, type Mirror } from "./fetch.ts";
import { resolveJava } from "./jdk.ts";
import { cacheDir, workDir } from "./paths.ts";
import { type ServerResult, startServer } from "./server.ts";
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

export type Side = "server" | "client";

export interface GameOptions {
	release: Release;
	overrides: Overrides;
	/** The raw directory for this run; the server writes `<raw>/server`, the client `<raw>/client`. */
	rawDir: string;
	logsDir: string;
	exporterJar: string;
	log: Log;
	/** Packs from the store's mirror before upstream (DESIGN §11.1). */
	mirror?: Mirror;
	/** The sides to export, by default both. The client joins the server, so it needs the server side too. */
	sides?: readonly Side[];
}

export interface GameReport {
	release: string;
	jdk: number;
	server: PreparedSide & ServerResult;
	/** Null when the client was not asked for, or the server failed before it could join. */
	client: (PreparedSide & ClientResult) | null;
	exporterTree: string;
}

/**
 * The game stage (DESIGN §3): the server boots and runs its collectors (`ready`, then `done`) and stays up; the
 * client joins it, waits for NEI (`ready`) and runs its collectors (`done`); then the server stops. Both packs and
 * the client's runtime are prepared before the server boots.
 */
export async function runGame(o: GameOptions): Promise<GameReport> {
	const sides = o.sides ?? ["server", "client"];
	if (!sides.includes("server"))
		throw new Error(
			"the client joins the server, so a client run needs the server side as well",
		);
	const server = await prepareSide(o.release, "server", o.log, o.mirror);
	const clientPack = sides.includes("client")
		? await prepareSide(o.release, "client", o.log, o.mirror)
		: null;
	const java = await resolveJava(o.release.jdk, cacheDir(), o.log);
	const exporterTree = await gitTree("exporter/src/main").catch(
		() => "uncommitted",
	);
	const client =
		clientPack === null
			? null
			: await prepareClient({
					root: clientPack.root,
					java,
					jdk: o.release.jdk,
					exporterJar: o.exporterJar,
					out: resolve(o.rawDir, "client"),
					release: o.release.id,
					exporterTree,
					disabled: o.overrides.disableMods,
					cache: cacheDir(),
					logPath: join(o.logsDir, "client.log"),
					log: o.log,
				});

	const running = await startServer({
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
	let clientResult: ClientResult | null = null;
	try {
		if (running.result.status === "ok" && client !== null)
			clientResult = await runClient(
				client,
				`127.0.0.1:${running.result.port}`,
				running.lost,
			);
	} finally {
		await running.stop();
	}

	const report: GameReport = {
		release: o.release.id,
		jdk: o.release.jdk,
		server: { ...server, ...running.result },
		client:
			clientPack === null || clientResult === null
				? null
				: { ...clientPack, ...clientResult },
		exporterTree,
	};
	await writeFile(
		join(o.logsDir, "game.json"),
		`${JSON.stringify(report, null, 2)}\n`,
	);
	return report;
}
