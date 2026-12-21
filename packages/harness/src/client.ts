import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DisabledMod, Jdk } from "@gtnh-almanac/catalog";
import type { Log } from "./fetch.ts";
import { LIMITS } from "./limits.ts";
import {
	gameArguments,
	hostPlatform,
	type LaunchSpec,
	readInstance,
	resolveLaunch,
} from "./prism.ts";
import {
	extractNatives,
	prepareRuntime,
	prismMetaPatch,
	type Runtime,
} from "./runtime.ts";
import { installExporter } from "./server.ts";
import {
	ACCOUNT_NAME,
	CLIENT_ENV,
	CLIENT_LANG,
	clientExportProperties,
	clientJvmFlags,
	clientOptions,
	HEADLESS_ENV,
	mergeOptions,
	offlineUuid,
	WINDOW,
	XVFB_SCREEN,
} from "./shape/client.ts";
import { disableMods } from "./shape/mods.ts";
import {
	crashed,
	type Game,
	launch,
	stopGame,
	waitForMarker,
	within,
} from "./supervise.ts";

/** The `${…}` values of the game's arguments for an offline launch (DESIGN §11.4 step 3). */
export function argumentValues(
	spec: Pick<LaunchSpec, "minecraftVersion">,
	runtime: Pick<Runtime, "assetsDir" | "assetIndex">,
	gameDir: string,
): Record<string, string> {
	return {
		auth_player_name: ACCOUNT_NAME,
		version_name: spec.minecraftVersion ?? runtime.assetIndex,
		game_directory: gameDir,
		assets_root: runtime.assetsDir,
		assets_index_name: runtime.assetIndex,
		auth_uuid: offlineUuid(ACCOUNT_NAME),
		auth_access_token: "0",
		user_properties: "{}",
		user_type: "legacy",
	};
}

/**
 * The java command line of a client launch: our heap flags, the patches' `+jvmArgs`, the natives directory, the
 * exporter's properties, the classpath, the main class, then the game's arguments and the window size.
 */
export function clientArgs(o: {
	spec: LaunchSpec;
	runtime: Runtime;
	jdk: Jdk;
	gameDir: string;
	nativesDir: string;
	properties: readonly string[];
}): string[] {
	return [
		...clientJvmFlags(o.jdk),
		...o.spec.jvmArgs,
		`-Djava.library.path=${o.nativesDir}`,
		`-Dorg.lwjgl.system.SharedLibraryExtractPath=${o.nativesDir}`,
		...o.properties,
		"-cp",
		o.runtime.classpath.join(":"),
		o.spec.mainClass,
		...gameArguments(o.spec, argumentValues(o.spec, o.runtime, o.gameDir)),
		"--width",
		String(WINDOW.width),
		"--height",
		String(WINDOW.height),
	];
}

/** The client's `$XDG_DATA_HOME`, where lwjgl3ify writes its desktop entry; it must exist to be used. */
export const xdgDataHome = (instanceRoot: string) =>
	join(instanceRoot, "xdg-data");

/**
 * The process to spawn: `xvfb-run` with Mesa llvmpipe, or `$ALMANAC_DISPLAY` without Xvfb when it is set (DESIGN
 * §11.7). The game gets an X display only, so GLFW cannot pick Wayland, and its XDG data stays in the instance.
 */
export function displayCommand(
	java: string,
	args: readonly string[],
	o: {
		instanceRoot: string;
		xvfbLog: string;
		/** The X authority file, on a path without spaces: xvfb-run passes it to Xvfb unquoted. */
		xauth: string;
		env?: NodeJS.ProcessEnv;
	},
): {
	command: string;
	args: string[];
	env: NodeJS.ProcessEnv;
	display: string;
} {
	const base = Object.fromEntries(
		Object.entries(o.env ?? process.env).filter(
			([key]) => key !== "WAYLAND_DISPLAY",
		),
	);
	const env = {
		...base,
		...CLIENT_ENV,
		XDG_DATA_HOME: xdgDataHome(o.instanceRoot),
	};
	const display = base.ALMANAC_DISPLAY;
	if (display)
		return {
			command: java,
			args: [...args],
			env: { ...env, DISPLAY: display },
			display,
		};
	return {
		command: "xvfb-run",
		args: [
			"-a",
			"-e",
			o.xvfbLog,
			// An auth file of our own: xvfb-run removes its temporary one only on a clean exit.
			"-f",
			o.xauth,
			"-s",
			`-screen 0 ${XVFB_SCREEN}`,
			java,
			...args,
		],
		env: { ...env, ...HEADLESS_ENV },
		display: "xvfb",
	};
}

export interface ClientOptions {
	/** The instance root: the directory holding `mmc-pack.json` and `patches/`. */
	root: string;
	java: string;
	jdk: Jdk;
	exporterJar: string;
	/** The exporter's output directory: `<raw>/client`. */
	out: string;
	release: string;
	exporterTree: string;
	disabled: readonly DisabledMod[];
	cache: string;
	logPath: string;
	log: Log;
}

export interface ClientResult {
	status: "ok" | "failed";
	reason: string | null;
	/** `xvfb`, or the `$ALMANAC_DISPLAY` the client ran on. */
	display: string;
	disabledJars: string[];
	/** Reading the instance, the Mojang runtime and the instance's files before the first launch. */
	prepareMs: number | null;
	/** Launch to `ready` (joined, NEI loaded). */
	bootMs: number | null;
	/** `ready` to `done`: the client collectors. */
	exportMs: number | null;
	/** Peak resident set of the client JVM (VmHWM), in KiB. */
	peakRssKiB: number | null;
	exitCode: number | null;
	attempts: number;
}

export interface PreparedClient {
	options: ClientOptions;
	gameDir: string;
	/** The java arguments up to the join address; `launchArgs` adds it. */
	jvm: string[];
	main: string[];
	disabledJars: string[];
	prepareMs: number;
}

/**
 * Everything before the client's launch (DESIGN §11.4 steps 1–4): the launch description from the instance, the
 * Mojang runtime, `options.txt`, the disabled mods, the exporter jar and the natives. It needs no server, so it runs
 * before the server boots.
 */
export async function prepareClient(o: ClientOptions): Promise<PreparedClient> {
	const started = Date.now();
	const gameDir = join(o.root, ".minecraft");
	const spec = resolveLaunch(
		await readInstance(o.root, prismMetaPatch(o.cache)),
		hostPlatform(),
	);
	o.log(
		`  client: ${spec.components.join(", ")}; main class ${spec.mainClass}`,
	);
	const runtime = await prepareRuntime(spec, o.root, o.cache, o.log);
	const nativesDir = join(o.root, "natives");
	await extractNatives(runtime.nativeJars, nativesDir);
	await mkdir(xdgDataHome(o.root), { recursive: true });

	const optionsPath = join(gameDir, "options.txt");
	await writeFile(
		optionsPath,
		mergeOptions(
			await readFile(optionsPath, "utf8").catch(() => null),
			clientOptions(CLIENT_LANG),
		),
	);
	const mods = join(gameDir, "mods");
	const disabledJars = await disableMods(mods, o.disabled);
	await installExporter(mods, o.exporterJar);

	const args = clientArgs({
		spec,
		runtime,
		jdk: o.jdk,
		gameDir,
		nativesDir,
		properties: [
			`-Dalmanac.out=${o.out}`,
			`-Dalmanac.release=${o.release}`,
			`-Dalmanac.exporterTree=${o.exporterTree}`,
			...clientExportProperties(CLIENT_LANG),
		],
	});
	const cp = args.indexOf("-cp");
	return {
		options: o,
		gameDir,
		jvm: args.slice(0, cp),
		main: args.slice(cp),
		disabledJars,
		prepareMs: Date.now() - started,
	};
}

/** The full java arguments with the server to join (`almanac.join`, DESIGN §12.2). */
export const launchArgs = (p: PreparedClient, address: string) => [
	...p.jvm,
	`-Dalmanac.join=${address}`,
	...p.main,
];

/**
 * Launches the prepared client against a running server, waits for `ready` (joined, NEI loaded) and `done`
 * (client collectors), and lets the exporter shut the client down (DESIGN §3, §11.5). A crash with exit 134/137
 * or an OutOfMemoryError gets one restart against the same server; `serverLost` ends the wait as soon as the
 * server goes away.
 */
export async function runClient(
	p: PreparedClient,
	address: string,
	serverLost: () => string | null,
): Promise<ClientResult> {
	const o = p.options;
	await mkdir(dirname(o.logPath), { recursive: true });
	const xauthDir = await mkdtemp(join(tmpdir(), "almanac-xvfb-"));
	const launchCommand = displayCommand(o.java, launchArgs(p, address), {
		instanceRoot: o.root,
		xvfbLog: join(dirname(o.logPath), "xvfb.log"),
		xauth: join(xauthDir, "Xauthority"),
	});
	await writeFile(
		join(dirname(o.logPath), "client.argv"),
		`${[launchCommand.command, ...launchCommand.args].join("\n")}\n`,
	);
	const logFile = createWriteStream(o.logPath, { flags: "w" });
	const result: ClientResult = {
		status: "failed",
		reason: null,
		display: launchCommand.display,
		disabledJars: p.disabledJars,
		prepareMs: p.prepareMs,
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
			o.log(`  starting the client on ${result.display}, joining ${address}`);
			const started = Date.now();
			const game = launch({
				command: launchCommand.command,
				args: launchCommand.args,
				cwd: p.gameDir,
				env: launchCommand.env,
				log: logFile,
			});
			const outcome = await attemptClient(game, o, serverLost, result, started);
			result.peakRssKiB = Math.max(
				result.peakRssKiB ?? 0,
				game.peakRssKiB() ?? 0,
			);
			if (result.peakRssKiB === 0) result.peakRssKiB = null;
			if (outcome === "ok") {
				result.status = "ok";
				result.reason = null;
				break;
			}
			if (outcome !== "retry" || attempt === 2) break;
			o.log(`  client crashed (${result.reason}); restarting once`);
		}
	} finally {
		await new Promise<void>((resolve) => logFile.end(() => resolve()));
		await rm(xauthDir, { recursive: true, force: true });
	}
	return result;
}

async function attemptClient(
	game: Game,
	o: ClientOptions,
	serverLost: () => string | null,
	result: ClientResult,
	started: number,
): Promise<"ok" | "retry" | "failed"> {
	const fail = async (reason: string) => {
		result.reason = reason;
		const before = game.exited();
		result.exitCode = await terminate(game);
		return serverLost() === null && crashed(game, before) ? "retry" : "failed";
	};

	const notReady = await waitForMarker(
		game,
		o.out,
		"ready",
		LIMITS.clientReady,
		"client",
		serverLost,
	);
	if (notReady !== null) return fail(notReady);
	result.bootMs = Date.now() - started;
	o.log(
		`  client ready after ${(result.bootMs / 1000).toFixed(0)} s; collectors running`,
	);
	const notDone = await waitForMarker(
		game,
		o.out,
		"done",
		LIMITS.clientDone,
		"client",
		serverLost,
	);
	if (notDone !== null) return fail(notDone);
	result.exportMs = Date.now() - started - result.bootMs;
	o.log(
		`  client collectors done after ${(result.exportMs / 1000).toFixed(0)} s; waiting for the client to exit`,
	);
	if (!(await within(game.exit, LIMITS.clientStop)))
		o.log("  the client did not exit by itself; stopping it");
	result.exitCode = await terminate(game);
	return "ok";
}

/**
 * SIGTERM to the client's process group, then SIGKILL after 15 s. The SIGTERM lets Xvfb remove its lock file and
 * socket, which a SIGKILL would leave behind in /tmp.
 */
function terminate(game: Game): Promise<number | null> {
	game.kill("SIGTERM");
	return stopGame(game, 15_000);
}
