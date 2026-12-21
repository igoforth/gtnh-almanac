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
	findExporterJar,
	type GameReport,
	type Mirror,
	runGame,
	workDir,
} from "@gtnh-almanac/harness";
import { raw, SCHEMA_VERSION } from "@gtnh-almanac/schema";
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
import { headCommit, readTrees } from "../runkeys.ts";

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
		const log = await compress(join(logsDir, "server.log"));
		await store.upload(
			layout.logs(
				release.id,
				keys.gameKey,
				Number(process.env.GITHUB_RUN_ATTEMPT ?? 1),
				"server.log.zst",
			),
			log.path,
		);
		const run = raw.Run.safeParse(
			JSON.parse(
				await readFile(join(rawDir, "server", "run.json"), "utf8").catch(
					() => "null",
				),
			),
		);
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
	};
	const gates = runGates({
		candidate,
		same: pointer === null ? null : await loadBaseline(store, pointer),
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
	await store.upload(
		layout.db(release.id, keys.buildKey, "keys.jsonl.zst"),
		keysFile,
	);
	await store.put(
		layout.db(release.id, keys.buildKey, "report.json"),
		`${JSON.stringify({ ...published, files: { "data.sqlite": dataFile } }, null, 2)}\n`,
	);
	const next: Pointer = {
		release: release.id,
		schema: SCHEMA_VERSION,
		buildKey: keys.buildKey,
		gameKey: keys.gameKey,
		staticKey: keys.staticKey,
		contentHash: published.contentHash,
		tableHashes: published.tableHashes,
		files: { "data.sqlite": dataFile },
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
					`| server peak RSS | ${game.server.peakRssKiB === null ? "-" : `${(game.server.peakRssKiB / 2 ** 20).toFixed(2)} GiB`} |`,
					`| attempts | ${game.server.attempts} |`,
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
