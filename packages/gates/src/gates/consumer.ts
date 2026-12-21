import type { DatabaseSync } from "node:sqlite";
import { APPLICATION_ID } from "@gtnh-almanac/schema";
import { messageOf, openReadOnly, pragmaInt } from "../database.ts";
import { Findings } from "../findings.ts";

interface Query {
	subject: string;
	sql: string;
}

/** The queries a consumer runs first: the §5.5 views and the FTS index (DESIGN §16). */
export const CONSUMER_QUERIES: readonly Query[] = [
	{ subject: "item_view", sql: "SELECT * FROM item_view LIMIT 1" },
	{ subject: "slot_view", sql: "SELECT * FROM slot_view LIMIT 1" },
	{
		subject: "search",
		sql: "SELECT name, kind, key, lang FROM search WHERE search MATCH 'ing' LIMIT 1",
	},
];

/** What a consumer of `images.sqlite` reads: an icon with its PNG (DESIGN §5.4). */
export const IMAGE_QUERIES: readonly Query[] = [
	{
		subject: "images/icons",
		sql: "SELECT i.kind, i.key, m.png, m.width, m.height FROM icons i JOIN images m ON m.sha256 = i.image LIMIT 1",
	},
];

/** Opens one file read-only, checks the dataset identity and runs the queries; returns how many ran. */
function check(
	findings: Findings,
	path: string,
	userVersion: number,
	prefix: string,
	queries: readonly Query[],
): number {
	let db: DatabaseSync;
	try {
		db = openReadOnly(path);
	} catch (error) {
		findings.fail(
			`${prefix}open`,
			`cannot open read-only: ${messageOf(error)}`,
		);
		return 0;
	}
	let ran = 0;
	try {
		const applicationId = pragmaInt(db, "application_id");
		if (applicationId !== APPLICATION_ID)
			findings.fail(
				`${prefix}application-id`,
				`application_id is ${applicationId}, expected ${APPLICATION_ID}`,
			);
		const version = pragmaInt(db, "user_version");
		if (version !== userVersion)
			findings.fail(
				`${prefix}user-version`,
				`user_version is ${version}, expected ${userVersion}`,
			);
		for (const q of queries) {
			try {
				db.prepare(q.sql).all();
				ran++;
			} catch (error) {
				findings.fail(q.subject, messageOf(error));
			}
		}
	} catch (error) {
		findings.fail(`${prefix}open`, `cannot read: ${messageOf(error)}`);
	} finally {
		db.close();
	}
	return ran;
}

/**
 * G8 consumer compatibility (DESIGN §14 and §16): the file opens read-only with `node:sqlite`, carries the
 * dataset's `application_id` and the `user_version` the build was written with, and answers the consumer
 * queries. So does `images.sqlite`, when the candidate names it.
 *
 * Subjects: `open`, `application-id`, `user-version`, and each query's name (`item_view`, `slot_view`,
 * `search`); for images.sqlite the same with an `images/` prefix (`images/open`, `images/icons`, …).
 */
export function consumer(
	dbPath: string,
	userVersion: number,
	imagesPath?: string,
): {
	findings: Findings;
	summary: string;
} {
	const findings = new Findings();
	const ran = check(findings, dbPath, userVersion, "", CONSUMER_QUERIES);
	let images = "";
	if (imagesPath !== undefined) {
		const imageRan = check(
			findings,
			imagesPath,
			userVersion,
			"images/",
			IMAGE_QUERIES,
		);
		images = `; images.sqlite: ${imageRan} of ${IMAGE_QUERIES.length} queries ran`;
	}
	return {
		findings,
		summary: `opened read-only with node:sqlite (SQLite ${process.versions.sqlite}); ${ran} of ${CONSUMER_QUERIES.length} queries ran${images}`,
	};
}
