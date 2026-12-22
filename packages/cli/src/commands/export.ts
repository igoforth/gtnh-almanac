import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildRelease, readKeys } from "@gtnh-almanac/build";
import { readCatalog, readOverrides } from "@gtnh-almanac/catalog";
import {
	acknowledgementsHash,
	type GateResult,
	passed,
	readAcknowledged,
	runGates,
} from "@gtnh-almanac/gates";
import {
	cacheDir,
	fetchPack,
	findExporterJar,
	type GameReport,
	type Mirror,
	runGame,
	workDir,
} from "@gtnh-almanac/harness";
import { raw, SCHEMA_VERSION } from "@gtnh-almanac/schema";
import { runStatic } from "@gtnh-almanac/static";
import {
	downloadDir,
	layout,
	openStore,
	type Pointer,
	readPointer,
	type Store,
	uploadDir,
	writePointer,
} from "@gtnh-almanac/store";
import { type Outcome, planRelease } from "../plan.ts";
import {
	compress,
	KEEP_PREVIOUS,
	loadBaseline,
	loadPrevious,
	type PublishedReport,
	pullFile,
	uploadFile,
} from "../publish.ts";
import { findRelease } from "../release.ts";
import { headCommit, NO_STATIC_STAGE, readTrees } from "../runkeys.ts";

export interface ExportOptions {
	catalogDir: string;
	/** The outcome the workflow's plan job saw; the export stops when the plan has changed since. */
	expect?: Outcome;
	stage: "auto" | "game" | "build";
	force: boolean;
	/** The exporter jar, or a directory holding the build's jars. */
	exporter?: string;
}

const seconds = (ms: number | null) =>
	ms === null ? "-" : `${(ms / 1000).toFixed(0)} s`;
const gib = (kib: number | null) =>
	kib === null ? "-" : `${(kib / 2 ** 20).toFixed(2)} GiB`;
const runner = () =>
	process.env.GITHUB_ACTIONS === "true"
		? `github-hosted ${process.env.ImageOS ?? "runner"}`
		: "local";

export const storeMirror =
	(store: Store, release: string): Mirror =>
	(sha256, path) =>
		store.download(layout.pack(release, sha256), path);

/**
 * One release through the stages its plan outcome needs, then the gates, then publish or reject
 * (DESIGN §3). Run directories live under `$ALMANAC_WORK/<release>/run`; everything kept goes to the store.
 */
export async function runExport(id: string, o: ExportOptions): Promise<void> {
	const releases = await readCatalog(o.catalogDir);
	const release = findRelease(releases, id);
	const overrides = await readOverrides(o.catalogDir);
	const acknowledged = await readAcknowledged(o.catalogDir);
	const store = openStore();
	await store.verify();
	const trees = await readTrees();
	const plan = await planRelease(
		release,
		overrides,
		trees,
		store,
		acknowledged,
	);
	const { keys } = plan;

	if (
		o.expect !== undefined &&
		o.stage === "auto" &&
		!o.force &&
		o.expect !== plan.outcome
	) {
		console.log(
			`${release.id}: the plan is now ${plan.outcome} (${plan.reason}), not ${o.expect}; nothing to do in this job`,
		);
		return;
	}
	const outcome: Outcome = o.force
		? "full"
		: o.stage === "game"
			? "game+build"
			: o.stage === "build"
				? "build"
				: plan.outcome;
	console.log(
		`${release.id}: ${outcome} (${plan.reason}); build ${keys.buildKey.slice(0, 16)}`,
	);
	if (outcome === "none") return;

	const work = join(workDir(), release.id, "run");
	await rm(work, { recursive: true, force: true });
	const rawDir = join(work, "raw");
	const buildDir = join(work, "build");
	const logsDir = join(work, "logs");
	await mkdir(logsDir, { recursive: true });
	const problems: string[] = [];
	let game: GameReport | null = null;

	if (outcome === "game+build" || outcome === "full") {
		const exporterJar =
			o.exporter === undefined || o.exporter.endsWith(".jar")
				? (o.exporter ?? (await findExporterJar()))
				: await findExporterJar(o.exporter);
		game = await runGame({
			release,
			overrides,
			rawDir,
			logsDir,
			exporterJar,
			log: console.log,
			mirror: storeMirror(store, release.id),
		});
		const attempt = Number(process.env.GITHUB_RUN_ATTEMPT ?? 1);
		for (const side of game.client === null
			? (["server"] as const)
			: (["server", "client"] as const)) {
			const log = await compress(join(logsDir, `${side}.log`));
			await store.upload(
				layout.logs(release.id, keys.gameKey, attempt, `${side}.log.zst`),
				log.path,
			);
		}
		const readRun = async (side: "server" | "client") =>
			raw.Run.safeParse(
				JSON.parse(
					await readFile(join(rawDir, side, "run.json"), "utf8").catch(
						() => "null",
					),
				),
			);
		const run = await readRun("server");
		if (
			game.server.status !== "ok" ||
			!run.success ||
			run.data.status !== "ok"
		) {
			problems.push(
				`server: ${game.server.reason ?? "run.json is missing, invalid or failed"}`,
			);
			return finish(release.id, outcome, game, null, [], problems);
		}
		const clientRun = await readRun("client");
		if (
			game.client === null ||
			game.client.status !== "ok" ||
			!clientRun.success ||
			clientRun.data.status !== "ok"
		) {
			problems.push(
				`client: ${game.client?.reason ?? "run.json is missing, invalid or failed"}`,
			);
			return finish(release.id, outcome, game, null, [], problems);
		}
		await uploadDir(
			store,
			layout.raw(release.id, "game", keys.gameKey),
			rawDir,
		);
	} else if (outcome !== "gate") {
		const n = await downloadDir(
			store,
			layout.raw(release.id, "game", keys.gameKey),
			rawDir,
		);
		console.log(`  ${n} raw files from the store`);
	}

	// The static stage reads the client zip alone (DESIGN §3 stage 4): run it when its raw input is missing,
	// otherwise take the stored copy.
	if (keys.staticKey !== NO_STATIC_STAGE && outcome !== "gate") {
		const staticDir = join(rawDir, "static");
		const staticPrefix = layout.raw(release.id, "static", keys.staticKey);
		if (outcome === "static+build" || outcome === "full") {
			const pack = await fetchPack(
				release.client,
				cacheDir(),
				console.log,
				storeMirror(store, release.id),
			);
			const run = await runStatic({
				clientZip: pack.path,
				outDir: staticDir,
				release: release.id,
				tree: trees.staticTree as string,
				clientSha256: pack.sha256,
				log: console.log,
			});
			if (run.status !== "ok") {
				problems.push(`static: the stage finished ${run.status}`);
				return finish(release.id, outcome, game, null, [], problems);
			}
			await uploadDir(store, staticPrefix, staticDir);
		} else {
			const n = await downloadDir(store, staticPrefix, staticDir);
			console.log(`  ${n} static raw files from the store`);
		}
	}

	if (outcome === "gate") {
		await mkdir(buildDir, { recursive: true });
		const report = await store.get(
			layout.rejected(release.id, keys.buildKey, "report.json"),
		);
		if (report === null)
			throw new Error(
				`${release.id}: rejected build ${keys.buildKey} has no report`,
			);
		await writeFile(join(buildDir, "report.json"), report);
		const rejected = JSON.parse(report.toString("utf8")) as PublishedReport;
		const data = rejected.files?.["data.sqlite"];
		const keysFile = rejected.files?.["keys.jsonl"];
		if (data === undefined || keysFile === undefined)
			throw new Error(
				`${release.id}: rejected build ${keys.buildKey} lacks its files`,
			);
		await pullFile(store, data, join(buildDir, "data.sqlite"));
		const images = rejected.files?.["images.sqlite"];
		if (rejected.images !== undefined) {
			if (images === undefined)
				throw new Error(
					`${release.id}: rejected build ${keys.buildKey} lacks its images`,
				);
			await pullFile(store, images, join(buildDir, rejected.images.file));
		}
		await store.download(keysFile.key, join(buildDir, "keys.jsonl.zst"));
	} else {
		await buildRelease({
			rawDir,
			outDir: buildDir,
			dataset: {
				channel: release.channel ?? "",
				pack_server_sha256: release.server.sha256 ?? "",
				pack_client_sha256: release.client.sha256 ?? "",
				game_key: keys.gameKey,
				static_key: keys.staticKey,
				build_key: keys.buildKey,
				commit: await headCommit(),
				translations_commit: release.translations ?? "",
			},
		});
	}

	const report = JSON.parse(
		await readFile(join(buildDir, "report.json"), "utf8"),
	) as PublishedReport;
	const pointer = await readPointer(store, release.id);
	const candidate = {
		release: release.id,
		runKeys: keys,
		userVersion: SCHEMA_VERSION,
		report,
		keys: await readKeys(join(buildDir, "keys.jsonl.zst")),
		dbPath: join(buildDir, "data.sqlite"),
		...(report.images === undefined
			? {}
			: { imagesPath: join(buildDir, report.images.file) }),
	};
	const same = pointer === null ? null : await loadBaseline(store, pointer);
	const gates = runGates({
		candidate,
		same,
		previous: await loadPrevious(store, releases, release),
		acknowledged,
	});
	const published: PublishedReport = {
		...report,
		runKeys: keys,
		userVersion: SCHEMA_VERSION,
		gates,
		acknowledgementsHash: acknowledgementsHash(acknowledged, release.id),
	};
	const data = await compress(join(buildDir, "data.sqlite"));
	const images =
		report.images === undefined
			? null
			: await compress(join(buildDir, report.images.file));
	const keysFile = join(buildDir, "keys.jsonl.zst");

	if (!passed(gates)) {
		const files = {
			"data.sqlite": await uploadFile(
				store,
				layout.rejected(release.id, keys.buildKey, "data.sqlite.zst"),
				data,
			),
			"keys.jsonl": {
				key: layout.rejected(release.id, keys.buildKey, "keys.jsonl.zst"),
				sha256: "",
				size: 0,
			},
			...(images === null
				? {}
				: {
						"images.sqlite": await uploadFile(
							store,
							layout.rejected(release.id, keys.buildKey, "images.sqlite.zst"),
							images,
						),
					}),
		};
		await store.upload(files["keys.jsonl"].key, keysFile);
		await store.put(
			layout.rejected(release.id, keys.buildKey, "report.json"),
			`${JSON.stringify({ ...published, files }, null, 2)}\n`,
		);
		problems.push(
			`gates failed: the build is in rejected/${release.id}/${keys.buildKey.slice(0, 16)}…, the current pointer stays`,
		);
		return finish(release.id, outcome, game, published, gates, problems);
	}

	const unchanged =
		pointer !== null && pointer.contentHash === published.contentHash;
	const dataFile =
		unchanged && pointer.files["data.sqlite"] !== undefined
			? pointer.files["data.sqlite"]
			: await uploadFile(
					store,
					layout.db(release.id, keys.buildKey, "data.sqlite.zst"),
					data,
				);
	// images.sqlite has its own content hash: reuse the stored copy when that is unchanged too.
	const sameImages =
		same?.report.images?.contentHash !== undefined &&
		same.report.images.contentHash === report.images?.contentHash;
	const imagesFile =
		images === null
			? undefined
			: sameImages && pointer?.files["images.sqlite"] !== undefined
				? pointer.files["images.sqlite"]
				: await uploadFile(
						store,
						layout.db(release.id, keys.buildKey, "images.sqlite.zst"),
						images,
					);
	const files = {
		"data.sqlite": dataFile,
		...(imagesFile === undefined ? {} : { "images.sqlite": imagesFile }),
	};
	await store.upload(
		layout.db(release.id, keys.buildKey, "keys.jsonl.zst"),
		keysFile,
	);
	await store.put(
		layout.db(release.id, keys.buildKey, "report.json"),
		`${JSON.stringify({ ...published, files }, null, 2)}\n`,
	);
	const next: Pointer = {
		release: release.id,
		schema: SCHEMA_VERSION,
		buildKey: keys.buildKey,
		gameKey: keys.gameKey,
		staticKey: keys.staticKey,
		contentHash: published.contentHash,
		tableHashes: published.tableHashes,
		files,
		commit: await headCommit(),
		builtAt: new Date().toISOString(),
		runner: runner(),
		previous:
			pointer === null
				? []
				: [pointer.buildKey, ...pointer.previous]
						.filter((k) => k !== keys.buildKey)
						.slice(0, KEEP_PREVIOUS),
	};
	await writePointer(store, next);
	console.log(
		`  published ${release.id} build ${keys.buildKey.slice(0, 16)}${unchanged ? " (content unchanged: the pointer reuses the published files)" : ""}`,
	);
	return finish(release.id, outcome, game, published, gates, problems);
}

async function finish(
	release: string,
	outcome: Outcome,
	game: GameReport | null,
	report: PublishedReport | null,
	gates: readonly GateResult[],
	problems: readonly string[],
): Promise<void> {
	const lines = [
		`## ${release}: ${outcome}`,
		"",
		"| | |",
		"|---|---|",
		...(game === null
			? []
			: [
					`| server boot | ${seconds(game.server.bootMs)} |`,
					`| server collectors | ${seconds(game.server.exportMs)} |`,
					`| server peak RSS | ${gib(game.server.peakRssKiB)} |`,
					`| server attempts | ${game.server.attempts} |`,
					...(game.client === null
						? []
						: [
								`| client runtime and setup | ${seconds(game.client.prepareMs)} |`,
								`| client boot to NEI ready | ${seconds(game.client.bootMs)} |`,
								`| client collectors | ${seconds(game.client.exportMs)} |`,
								`| client peak RSS | ${gib(game.client.peakRssKiB)} |`,
								`| client attempts | ${game.client.attempts} (${game.client.display}) |`,
							]),
				]),
		...(report === null
			? []
			: [
					`| items | ${report.counts.items} |`,
					`| recipes | ${report.counts.recipes} (+${report.counts.duplicates} duplicates) |`,
					`| categories | ${Object.keys(report.counts.categories).length} |`,
					`| content hash | \`${report.contentHash.slice(0, 16)}\` |`,
					`| table hashes | ${Object.entries(report.tableHashes)
						.map(([t, h]) => `${t} \`${h.slice(0, 8)}\``)
						.join(", ")} |`,
				]),
		"",
		...(gates.length === 0
			? []
			: [
					"| gate | status | summary |",
					"|---|---|---|",
					...gates.map((g) => `| ${g.gate} | ${g.status} | ${g.summary} |`),
					"",
				]),
		...(problems.length === 0
			? []
			: ["**Problems**", "", ...problems.map((p) => `- ${p}`), ""]),
	];
	console.log(lines.join("\n"));
	for (const g of gates)
		for (const d of g.details) console.log(`  ${g.gate}: ${d}`);
	if (process.env.GITHUB_STEP_SUMMARY)
		await appendFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
	if (problems.length > 0) process.exitCode = 1;
}
