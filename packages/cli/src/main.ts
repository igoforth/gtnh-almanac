#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from "commander";
import { runBuild } from "./commands/build.ts";
import { parseStatuses, runCatalog } from "./commands/catalog.ts";
import { runDiscover } from "./commands/discover.ts";
import { runDump } from "./commands/dump.ts";
import { runEmitPackdata } from "./commands/emit.ts";
import { runExport } from "./commands/export.ts";
import { runFetch } from "./commands/fetch.ts";
import { runIndex } from "./commands/index.ts";
import { runMirror } from "./commands/mirror.ts";
import { runPlan } from "./commands/plan.ts";
import { runPromote } from "./commands/promote.ts";
import { runPull } from "./commands/pull.ts";
import { runRelease } from "./commands/release.ts";
import { OUTCOMES } from "./plan.ts";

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
	.option(
		"--from <file>",
		"read versions.json (or, with --daily, the release JSON) from a file",
	)
	.option(
		"--daily",
		"resolve the newest GTNH-Daily-Builds release into the rolling daily entry",
	)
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

const outcomeOption = new Option(
	"--expect <outcome>",
	"the plan outcome the workflow saw; stop when it has changed",
).choices(OUTCOMES);

program
	.command("plan")
	.description(
		"per release, what the next run needs: none, gate, build, static+build, game+build or full",
	)
	.argument("[releases...]", "release ids (default: every active release)")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option("--json", "print the workflow matrix as JSON")
	.option("--all", "keep releases whose outcome is none in the matrix")
	.action(runPlan);

program
	.command("export")
	.description(
		"one release through its planned stages, the gates, then publish or reject",
	)
	.argument("<release>", "release id")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.addOption(outcomeOption)
	.addOption(
		new Option(
			"--stage <stage>",
			"override the plan: game relaunches the game, build rebuilds from stored raw input",
		)
			.choices(["auto", "game", "build"])
			.default("auto"),
	)
	.option("--force", "relaunch everything, whatever the plan says", false)
	.option(
		"--exporter <path>",
		"exporter jar, or a directory of build jars (default exporter/build/libs)",
	)
	.action(runExport);

program
	.command("mirror")
	.description(
		"download packs, record their sha256 and size in the catalog, and copy them to the store",
	)
	.argument("[releases...]", "release ids (default: every active release)")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option("--accept-new", "accept an upstream file whose hash changed")
	.action(runMirror);

program
	.command("index")
	.description(
		"write missing changes.sqlite files and index.json; report, sync failure issues, prune",
	)
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option("--issues", "open, update and close export-failure issues with gh")
	.option("--prune", "delete raw input and builds no pointer needs")
	.action(runIndex);

program
	.command("promote")
	.description(
		"point a release at a stored build: a rollback, or a reviewed promotion of a rejected build",
	)
	.argument("<release>", "release id")
	.argument("<buildKey>", "the build to point at")
	.option("--catalog-dir <dir>", "the catalog directory", "catalog")
	.option(
		"--reason <text>",
		"why a rejected build is acceptable (written to catalog/acknowledged.json)",
	)
	.action(runPromote);

program
	.command("pull")
	.description(
		"download a release's published data.sqlite, verify it and decompress it",
	)
	.argument("<release>", "release id")
	.requiredOption("--out <path>", "where to write data.sqlite")
	.option("--images", "also pull images.sqlite")
	.option("--changes", "also pull changes.sqlite against the previous release")
	.action(runPull);

program
	.command("release")
	.description(
		"put every active release's published databases on GitHub Releases, with gh",
	)
	.option("--dry-run", "print the release notes instead")
	.action(runRelease);

program
	.command("emit")
	.description("write a release build in a consumer's own file format")
	.command("packdata")
	.description(
		"the alu brain's brain/packdata files from a release's published databases",
	)
	.argument("<release>", "release id")
	.requiredOption("--out <dir>", "the packdata directory to write")
	.option(
		"--name-lang <lang>",
		"the language of every name, falling back to en_US",
		"en_US",
	)
	.option(
		"--from <data.sqlite>",
		"read this data.sqlite (and the images.sqlite beside it) instead of pulling the release",
	)
	.action(runEmitPackdata);

try {
	await program.parseAsync();
} catch (error) {
	console.error(
		`almanac: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
}
