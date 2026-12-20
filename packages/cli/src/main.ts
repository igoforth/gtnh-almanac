#!/usr/bin/env node
import { Command, InvalidArgumentError } from "commander";
import { parseStatuses, runCatalog } from "./commands/catalog.ts";
import { runDiscover } from "./commands/discover.ts";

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

try {
	await program.parseAsync();
} catch (error) {
	console.error(
		`almanac: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
}
