import type { DatabaseSync } from "node:sqlite";
import { APPLICATION_ID, SCHEMA_VERSION } from "@gtnh-almanac/schema";
import { messageOf, openReadOnly, pragmaInt } from "../database.ts";
import { Findings } from "../findings.ts";

/** The queries a consumer runs first: the §5.5 views and the FTS index (DESIGN §16). */
export const CONSUMER_QUERIES: readonly { subject: string; sql: string }[] = [
	{ subject: "item_view", sql: "SELECT * FROM item_view LIMIT 1" },
	{ subject: "slot_view", sql: "SELECT * FROM slot_view LIMIT 1" },
	{
		subject: "search",
		sql: "SELECT name, kind, key, lang FROM search WHERE search MATCH 'ing' LIMIT 1",
	},
];

/**
 * G8 consumer compatibility (DESIGN §14 and §16): the file opens read-only with `node:sqlite`, carries the
 * dataset's `application_id` and this schema's `user_version`, and answers the consumer queries.
 *
 * Subjects: `open`, `application-id`, `user-version`, and each query's name (`item_view`, `slot_view`,
 * `search`).
 */
export function consumer(dbPath: string): {
	findings: Findings;
	summary: string;
} {
	const findings = new Findings();
	let db: DatabaseSync;
	try {
		db = openReadOnly(dbPath);
	} catch (error) {
		findings.fail("open", `cannot open read-only: ${messageOf(error)}`);
		return { findings, summary: "the file did not open" };
	}
	let ran = 0;
	try {
		const applicationId = pragmaInt(db, "application_id");
		if (applicationId !== APPLICATION_ID)
			findings.fail(
				"application-id",
				`application_id is ${applicationId}, expected ${APPLICATION_ID}`,
			);
		const userVersion = pragmaInt(db, "user_version");
		if (userVersion !== SCHEMA_VERSION)
			findings.fail(
				"user-version",
				`user_version is ${userVersion}, expected ${SCHEMA_VERSION}`,
			);
		for (const q of CONSUMER_QUERIES) {
			try {
				db.prepare(q.sql).all();
				ran++;
			} catch (error) {
				findings.fail(q.subject, messageOf(error));
			}
		}
	} catch (error) {
		findings.fail("open", `cannot read: ${messageOf(error)}`);
	} finally {
		db.close();
	}
	return {
		findings,
		summary: `opened read-only with node:sqlite (SQLite ${process.versions.sqlite}); ${ran} of ${CONSUMER_QUERIES.length} queries ran`,
	};
}
