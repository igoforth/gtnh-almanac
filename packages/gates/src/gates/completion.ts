import type { DatabaseSync } from "node:sqlite";
import type { BuildReport } from "@gtnh-almanac/build";
import { Findings } from "../findings.ts";
import type { Thresholds } from "../thresholds.ts";

const SIDES = ["server", "client", "static"] as const;
type Side = (typeof SIDES)[number];
type Status = "complete" | "partial" | "failed" | "absent";

type CollectorRow = {
	side: Side;
	collector: string;
	status: Status;
	rows: number;
};

/** The mod a collector reads, from `collectorMods`: an exact key, else the longest `prefix*` key that matches. */
export function modOf(
	collector: string,
	collectorMods: Readonly<Record<string, string>>,
): string | undefined {
	if (Object.hasOwn(collectorMods, collector)) return collectorMods[collector];
	let best: [string, string] | undefined;
	for (const [pattern, mod] of Object.entries(collectorMods)) {
		if (!pattern.endsWith("*")) continue;
		const prefix = pattern.slice(0, -1);
		if (
			collector.startsWith(prefix) &&
			(best === undefined || prefix.length > best[0].length)
		)
			best = [prefix, mod];
	}
	return best?.[1];
}

/** `categories.source` of the categories a collector fills: NEI pages for `nei-*`, registry families otherwise. */
const sourceOf = (collector: string) =>
	collector.startsWith("nei-") ? "nei" : "registry";

/** Why a side whose run does not count fails, by its state in the build report. */
const SIDE_FAILURES: Readonly<Record<string, string>> = {
	failed: "run.json status is failed",
	unfinished: "the side wrote a run.json but no done marker",
	absent: "the side did not run",
};

/**
 * G1 completion (DESIGN §14), from the build report's side states and the `collectors` table. A side is judged
 * when it is listed in `thresholds.G1.sides` or left a run.json. A judged side ran to `done` with status `ok`,
 * and every collector is `complete`; `absent` only where its mod is not loaded on that side; `partial` only
 * when it is partial-tolerant and a category of its source is marked `truncated`.
 *
 * Subjects: `<side>` for the side as a whole (did not run, no `done`, status failed, or every collector
 * `absent`); `<side>/<collector>` for one collector; `open` when the file cannot be read.
 */
export function completion(
	db: DatabaseSync,
	thresholds: Thresholds["G1"],
	sides?: BuildReport["sides"],
): { findings: Findings; summary: string } {
	const findings = new Findings();
	const rows = db
		.prepare(
			"SELECT side, collector, status, rows FROM collectors ORDER BY side, collector",
		)
		.all() as CollectorRow[];
	// The static stage reads the client pack, so its mods are the client's.
	const loaded = (side: Side, mod: string) =>
		db
			.prepare(
				side === "server"
					? "SELECT 1 FROM mods WHERE mod_id = ? AND on_server = 1"
					: "SELECT 1 FROM mods WHERE mod_id = ? AND on_client = 1",
			)
			.get(mod) !== undefined;
	const truncated = (source: string) =>
		Number(
			(
				db
					.prepare(
						"SELECT count(*) AS n FROM categories WHERE truncated = 1 AND source = ?",
					)
					.get(source) as { n: number }
			).n,
		);

	const required = new Set<Side>(thresholds.sides);
	// The report records server and client; a side it does not record (static) is judged only when required.
	const stateOf = (side: Side): string | undefined =>
		side === "static" ? undefined : sides?.[side]?.status;
	const judged = SIDES.filter(
		(side) =>
			required.has(side) ||
			(stateOf(side) !== undefined && stateOf(side) !== "absent"),
	);
	const tolerant = new Set(thresholds.partialTolerant);
	const parts: string[] = [];
	for (const side of judged) {
		const own = rows.filter((r) => r.side === side);
		const tally: Record<Status, number> = {
			complete: 0,
			partial: 0,
			failed: 0,
			absent: 0,
		};
		for (const r of own) tally[r.status]++;
		parts.push(
			`${side}: ${own.length} collectors, ${tally.complete} complete, ${tally.partial} partial, ${tally.absent} absent, ${tally.failed} failed`,
		);
		const state = stateOf(side);
		if (state !== undefined && state !== "ok") {
			findings.fail(
				side,
				SIDE_FAILURES[state] ?? `the side does not count (${state})`,
			);
			// A side that never reached `done` has every collector absent; the side failure says it all.
			if (state !== "failed") continue;
		}
		if (own.every((r) => r.status === "absent")) {
			findings.fail(
				side,
				own.length === 0
					? "no collectors recorded"
					: `all ${own.length} collectors absent`,
			);
			continue;
		}
		for (const r of own) {
			const subject = `${side}/${r.collector}`;
			if (r.status === "failed") {
				findings.fail(subject, `failed after ${r.rows} rows`);
			} else if (r.status === "absent") {
				const mod = modOf(r.collector, thresholds.collectorMods);
				if (mod === undefined)
					findings.fail(subject, "absent; the collector is always required");
				else if (loaded(side, mod))
					findings.fail(subject, `absent while ${mod} is loaded on ${side}`);
				else findings.note(`${subject}: absent, ${mod} not loaded on ${side}`);
			} else if (r.status === "partial") {
				if (!tolerant.has(r.collector)) {
					findings.fail(
						subject,
						`partial with ${r.rows} rows; the collector is not partial-tolerant`,
					);
					continue;
				}
				const source = sourceOf(r.collector);
				const marked = truncated(source);
				if (marked === 0)
					findings.fail(
						subject,
						`partial with ${r.rows} rows, but no ${source} category is marked truncated`,
					);
				else
					findings.note(
						`${subject}: partial with ${r.rows} rows, ${marked} ${source} categories truncated`,
					);
			}
		}
	}
	const skipped = SIDES.filter(
		(side) => !judged.includes(side) && rows.some((r) => r.side === side),
	);
	if (skipped.length > 0)
		findings.note(
			`not judged (did not run, not required in G1 sides): ${skipped.join(", ")}`,
		);
	return { findings, summary: parts.join("; ") };
}
