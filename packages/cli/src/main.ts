#!/usr/bin/env node
import { Command, InvalidArgumentError } from "commander";
import { runBuild } from "./commands/build.ts";
import { parseStatuses, runCatalog } from "./commands/catalog.ts";
import { runDiscover } from "./commands/discover.ts";
import { runDump } from "./commands/dump.ts";
import { runExport } from "./commands/export.ts";
import { runFetch } from "./commands/fetch.ts";

const program = new Command("almanac")
	.description(
		"Export GT New Horizons static game data and publish it as SQLite, one set per release",
	)
	.showHelpAfterError();

program
	.command("discover")
	.description(
		"refresh catalog/releases.json from gtnewhorizons.com/versions.json",
	)
	.option("--from <file>", "read versions.json from a file instead of the site")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.action(runDiscover);

program
	.command("catalog")
	.description("print the release catalog as a table")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option(
		"--status <list>",
		"only these statuses, comma-separated",
		(value) => {
			try {
				return parseStatuses(value);
			} catch (error) {
				throw new InvalidArgumentError((error as Error).message);
			}
		},
	)
	.action(runCatalog);

program
	.command("build")
	.description(
		"build data.sqlite, keys.jsonl.zst and report.json from a raw export directory",
	)
	.argument("<raw>", "raw directory holding server/ and client/")
	.requiredOption("--out <dir>", "output directory")
	.action(runBuild);

program
	.command("dump")
	.description(
		"print a database's content as canonical JSONL, one [table, ...values] array per row",
	)
	.argument("<db>", "data.sqlite path")
	.option("--table <name>", "only this table")
	.action(runDump);

program
	.command("fetch")
	.description(
		"download, verify and unpack a release's packs into $ALMANAC_WORK",
	)
	.argument("<release>", "release id")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option("--side <side>", "server, client or both", "both")
	.action(runFetch);

program
	.command("export")
	.description(
		"run one release through the game (server side) and the build into a local run directory",
	)
	.argument("<release>", "release id")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option(
		"--stage <stage>",
		"game: launch the game, then build; build: rebuild from the raw input already there",
		"game",
	)
	.option("--out <dir>", "run directory (default .almanac/runs/<release>)")
	.option(
		"--exporter <path>",
		"exporter jar, or a directory of build jars (default exporter/build/libs)",
	)
	.action(runExport);

try {
	await program.parseAsync();
} catch (error) {
	console.error(
		`almanac: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
}
