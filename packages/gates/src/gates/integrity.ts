import type { DatabaseSync } from "node:sqlite";
import {
	APPLICATION_ID,
	compareStrings,
	FLUID_DISPLAY_REGISTRIES,
	SCHEMA_VERSION,
} from "@gtnh-almanac/schema";
import { messageOf, pragmaInt } from "../database.ts";
import { Findings, listed, percent } from "../findings.ts";
import type { Thresholds } from "../thresholds.ts";
import type { Candidate } from "../types.ts";

/** Slot references to fluid-display items, directly, through an NBT stack, or as a member of a choice slot. */
const FLUID_DISPLAY_SQL = `
WITH display AS (
  SELECT i.subject AS id, i.registry FROM items i
  WHERE i.registry IN (SELECT value FROM json_each(?1))
  UNION ALL
  SELECT st.subject, i.registry FROM stacks st JOIN items i ON i.subject = st.item
  WHERE i.registry IN (SELECT value FROM json_each(?1))
),
used AS (
  SELECT sl.recipe, d.registry FROM slots sl JOIN display d ON d.id = sl.subject
  UNION ALL
  SELECT sl.recipe, d.registry FROM slots sl
  JOIN choice_members cm ON cm.choice = sl.subject JOIN display d ON d.id = cm.member
)
SELECT registry, count(*) AS refs, count(DISTINCT recipe) AS recipes
FROM used GROUP BY registry ORDER BY registry`;

/**
 * G2 integrity (DESIGN §14), from the build report and the database file.
 *
 * Subjects, one per check: `invalid-rows:<side>/<collector>`, `integrity` (integrity_check and
 * foreign_key_check, at build time and on the file), `images-integrity` (the same for images.sqlite, at build
 * time), `recipe-collisions`, `category-collisions`, `fluid-display`, `application-id`, `user-version`;
 * `open` when the file cannot be read.
 */
export function integrity(
	db: DatabaseSync,
	candidate: Candidate,
	thresholds: Thresholds["G2"],
): { findings: Findings; summary: string } {
	const findings = new Findings();
	const { report } = candidate;

	const collectorRows = new Map(
		(
			db.prepare("SELECT side, collector, rows FROM collectors").all() as {
				side: string;
				collector: string;
				rows: number;
			}[]
		).map((r) => [`${r.side}/${r.collector}`, r.rows]),
	);
	let invalidTotal = 0;
	const invalidBySource = Object.entries(report.invalid).sort(([a], [b]) =>
		compareStrings(a, b),
	);
	for (const [source, invalid] of invalidBySource) {
		if (invalid <= 0) continue;
		invalidTotal += invalid;
		const subject = `invalid-rows:${source}`;
		const collector = source.slice(source.indexOf("/") + 1);
		if (!collector.startsWith("nei-")) {
			findings.fail(
				subject,
				`${invalid} rows failed their schema; a registry collector allows none`,
			);
			continue;
		}
		const rows = collectorRows.get(source) ?? 0;
		const share = rows === 0 ? Number.POSITIVE_INFINITY : invalid / rows;
		const line = `${invalid} of ${rows} rows failed their schema (${rows === 0 ? "no rows reported" : percent(share)}), at most ${percent(thresholds.neiInvalidRatio)} allowed`;
		if (share > thresholds.neiInvalidRatio) findings.fail(subject, line);
		else findings.note(`${subject}: ${line}`);
	}

	const problems = [...report.integrity];
	try {
		problems.push(
			...db
				.prepare("PRAGMA integrity_check")
				.all()
				.map((r) => String(Object.values(r)[0]))
				.filter((v) => v !== "ok"),
			...db
				.prepare("PRAGMA foreign_key_check")
				.all()
				.map((r) => `foreign key: ${JSON.stringify({ ...r })}`),
		);
	} catch (error) {
		problems.push(`the file check stopped: ${messageOf(error)}`);
	}
	if (problems.length > 0)
		findings.fail(
			"integrity",
			`${problems.length} problems: ${listed(
				problems.map((p) => messageOf(p)),
				5,
			)}`,
		);

	const { recipes, categories } = report.collisions;
	if (recipes.length > 0)
		findings.fail(
			"recipe-collisions",
			`${recipes.length} recipe keys with different content: ${listed(recipes, 50)}`,
		);
	if (categories.length > 0)
		findings.fail(
			"category-collisions",
			`${categories.length} category keys used twice: ${listed(categories, 50)}`,
		);

	const imageProblems = report.images?.integrity ?? [];
	if (imageProblems.length > 0)
		findings.fail(
			"images-integrity",
			`${imageProblems.length} problems in images.sqlite: ${listed(
				imageProblems.map((p) => messageOf(p)),
				5,
			)}`,
		);

	let displayRefs = 0;
	const used = db
		.prepare(FLUID_DISPLAY_SQL)
		.all(JSON.stringify([...FLUID_DISPLAY_REGISTRIES])) as {
		registry: string;
		refs: number;
		recipes: number;
	}[];
	for (const u of used) {
		displayRefs += u.refs;
		findings.fail(
			"fluid-display",
			`${u.refs} slot references in ${u.recipes} recipes to ${u.registry}`,
		);
	}

	const applicationId = pragmaInt(db, "application_id");
	if (applicationId !== APPLICATION_ID)
		findings.fail(
			"application-id",
			`application_id is ${applicationId}, expected ${APPLICATION_ID}`,
		);
	// A build is judged against the schema it was written with, so a retired release keeps passing
	// (DESIGN §5.6); a schema newer than this code is unknown.
	const userVersion = pragmaInt(db, "user_version");
	if (candidate.userVersion < 1 || candidate.userVersion > SCHEMA_VERSION)
		findings.fail(
			"user-version",
			`the candidate is described as user_version ${candidate.userVersion}, which this schema (${SCHEMA_VERSION}) does not know`,
		);
	if (candidate.userVersion !== userVersion)
		findings.fail(
			"user-version",
			`user_version is ${userVersion}, the candidate is described as ${candidate.userVersion}`,
		);

	const summary = [
		`${invalidTotal} invalid rows`,
		`${problems.length} integrity problems`,
		`${recipes.length} recipe and ${categories.length} category collisions`,
		`${displayRefs} fluid-display references`,
		`application_id ${applicationId}, user_version ${userVersion}`,
	].join("; ");
	return { findings, summary };
}
