import { appendFile } from "node:fs/promises";
import {
	type Release,
	readCatalog,
	readOverrides,
} from "@gtnh-almanac/catalog";
import { readAcknowledged } from "@gtnh-almanac/gates";
import { openStore } from "@gtnh-almanac/store";
import { type PlanEntry, planRelease } from "../plan.ts";
import { findRelease } from "../release.ts";
import { readTrees } from "../runkeys.ts";
import { formatTable } from "../table.ts";

export interface PlanOptions {
	catalogDir: string;
	json?: boolean;
	/** Keep `none` entries in the matrix, for dispatch runs that force a stage. */
	all?: boolean;
}

/** The releases a run covers: the ones named, else every `active` release (DESIGN §13.3). */
export function scope(
	releases: readonly Release[],
	ids: readonly string[],
): Release[] {
	return ids.length === 0
		? releases.filter((r) => r.status === "active")
		: ids.map((id) => findRelease(releases, id));
}

export async function computePlan(
	catalogDir: string,
	ids: readonly string[],
): Promise<PlanEntry[]> {
	const releases = await readCatalog(catalogDir);
	const overrides = await readOverrides(catalogDir);
	const acknowledged = await readAcknowledged(catalogDir);
	const store = openStore();
	await store.verify();
	const trees = await readTrees();
	const entries: PlanEntry[] = [];
	for (const release of scope(releases, ids))
		entries.push(
			await planRelease(release, overrides, trees, store, acknowledged),
		);
	return entries;
}

/**
 * `almanac plan`: per release, what the next run needs (DESIGN §10). With `--json`, prints the workflow matrix
 * `[{release, outcome, jdk}]` without the `none` entries, and writes `matrix` and `game` to `$GITHUB_OUTPUT`.
 */
export async function runPlan(ids: string[], o: PlanOptions): Promise<void> {
	const entries = await computePlan(o.catalogDir, ids);
	const matrix = entries
		.filter((e) => o.all || e.outcome !== "none")
		.map((e) => ({ release: e.release, outcome: e.outcome, jdk: e.jdk }));
	const game = matrix.some(
		(e) => e.outcome === "full" || e.outcome === "game+build",
	);
	if (process.env.GITHUB_OUTPUT)
		await appendFile(
			process.env.GITHUB_OUTPUT,
			`matrix=${JSON.stringify(matrix)}\ngame=${game}\n`,
		);
	if (o.json) {
		console.log(JSON.stringify(matrix));
		return;
	}
	console.log(
		formatTable(
			["release", "outcome", "build", "reason"],
			entries.map((e) => [
				e.release,
				e.outcome,
				e.keys.buildKey.slice(0, 16),
				e.reason,
			]),
		),
	);
}
