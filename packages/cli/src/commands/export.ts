import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildRelease } from "@gtnh-almanac/build";
import { readCatalog, readOverrides } from "@gtnh-almanac/catalog";
import {
	findExporterJar,
	type GameReport,
	runGame,
} from "@gtnh-almanac/harness";
import { raw } from "@gtnh-almanac/schema";
import { findRelease } from "../release.ts";

export interface ExportOptions {
	catalogDir: string;
	stage: "game" | "build";
	out?: string;
	/** The exporter jar, or a directory holding the build's jars. */
	exporter?: string;
}

const seconds = (ms: number | null) =>
	ms === null ? "-" : `${(ms / 1000).toFixed(0)} s`;

/**
 * One release through game (server side) and build into a local run directory: `<out>/raw/server`,
 * `<out>/logs`, `<out>/build`. M4 replaces the directory with the store, the plan and the gates.
 */
export async function runExport(id: string, o: ExportOptions): Promise<void> {
	const release = findRelease(await readCatalog(o.catalogDir), id);
	const out = resolve(o.out ?? join(".almanac", "runs", release.id));
	const rawDir = join(out, "raw");
	const logsDir = join(out, "logs");
	await mkdir(logsDir, { recursive: true });
	const problems: string[] = [];

	let game: GameReport | null = null;
	if (o.stage === "game") {
		const exporterJar =
			o.exporter === undefined || o.exporter.endsWith(".jar")
				? (o.exporter ?? (await findExporterJar()))
				: await findExporterJar(o.exporter);
		console.log(
			`${release.id}: game stage, JDK ${release.jdk}, exporter ${exporterJar}`,
		);
		game = await runGame({
			release,
			overrides: await readOverrides(o.catalogDir),
			rawDir,
			logsDir,
			exporterJar,
			log: console.log,
		});
		if (game.server.status !== "ok")
			problems.push(`server: ${game.server.reason}`);
	}

	const runPath = join(rawDir, "server", "run.json");
	const run = raw.Run.safeParse(
		JSON.parse(await readFile(runPath, "utf8").catch(() => "null")),
	);
	if (!run.success) problems.push(`server: ${runPath} is missing or invalid`);
	else {
		if (run.data.status !== "ok")
			problems.push("server: run.json status failed");
		for (const c of run.data.collectors)
			if (c.status !== "complete")
				problems.push(`server/${c.id}: ${c.status} ${c.notes.join("; ")}`);
	}

	const report = await buildRelease({
		rawDir,
		outDir: join(out, "build"),
		dataset: { channel: release.channel ?? "" },
	});
	for (const [collector, n] of Object.entries(report.invalid))
		problems.push(`invalid rows: ${collector} ${n}`);
	for (const c of [
		...report.collisions.recipes,
		...report.collisions.categories,
	])
		problems.push(`collision: ${c}`);
	for (const line of report.integrity) problems.push(`integrity: ${line}`);

	const lines = [
		`## ${release.id}`,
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
		`| items | ${report.counts.items} |`,
		`| recipes | ${report.counts.recipes} (+${report.counts.duplicates} duplicates) |`,
		`| categories | ${Object.keys(report.counts.categories).length} |`,
		`| ore names | ${report.counts.subjects.ore ?? 0} |`,
		`| fluids | ${report.counts.subjects.fluid ?? 0} |`,
		`| content hash | \`${report.contentHash.slice(0, 16)}\` |`,
		`| table hashes | ${Object.entries(report.tableHashes)
			.map(([t, h]) => `${t} \`${h.slice(0, 8)}\``)
			.join(", ")} |`,
		"",
		...(run.success
			? [
					"| collector | status | rows | time |",
					"|---|---|---|---|",
					...run.data.collectors.map(
						(c) => `| ${c.id} | ${c.status} | ${c.rows} | ${seconds(c.ms)} |`,
					),
					"",
				]
			: []),
		...(problems.length === 0
			? ["All server collectors complete; the build is sound."]
			: ["**Problems**", "", ...problems.map((p) => `- ${p}`)]),
		"",
	];
	console.log(lines.join("\n"));
	if (process.env.GITHUB_STEP_SUMMARY)
		await appendFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
	if (problems.length > 0) process.exitCode = 1;
}
