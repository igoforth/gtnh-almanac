import type { DatabaseSync } from "node:sqlite";
import type { BuildReport } from "@gtnh-almanac/build";
import { Findings } from "../findings.ts";
import type { Thresholds } from "../thresholds.ts";

type Side = "server" | "client" | "static";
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

/**
 * G1 completion (DESIGN §14), from the `collectors` table. For each side in `thresholds.G1.sides`, every
 * collector is `complete`; `absent` only where its mod is not loaded on that side; `partial` only when it is
 * partial-tolerant and a category of its source is marked `truncated`.
 *
 * Subjects: `<side>/<collector>` for one collector; `<side>` when the side did not run at all (every
 * collector `absent`, which is how the build records a side with no `done` marker); `open` when the file
 * cannot be read.
 */
export function completion(
	db: DatabaseSync,
	thresholds: Thresholds["G1"],
	sides?: BuildReport["sides"],
): { findings: Findings; summary: string } {
	const findings = new Findings();
	// "Both sides wrote `done` with `status: ok`": a run.json that says failed fails its side, even when its
	// collectors say complete.
	for (const side of thresholds.sides) {
		const state = sides?.[side as "server" | "client"];
		if (state !== undefined && state.status !== "ok") {
			findings.fail(
				side,
				state.status === "failed"
					? "run.json status is failed"
					: `the side does not count: ${state.reason}`,
			);
		}
	}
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

	const expected = new Set<string>(thresholds.sides);
	const tolerant = new Set(thresholds.partialTolerant);
	const ignored = [
		...new Set(rows.map((r) => r.side).filter((s) => !expected.has(s))),
	];
	const parts: string[] = [];
	for (const side of thresholds.sides) {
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
		if (own.every((r) => r.status === "absent")) {
			findings.fail(
				side,
				own.length === 0
					? "the side did not run: no collectors recorded"
					: `the side did not run: all ${own.length} collectors absent`,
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
	if (ignored.length > 0)
		findings.note(`not judged (not in G1 sides): ${ignored.join(", ")}`);
	return { findings, summary: parts.join("; ") };
}
