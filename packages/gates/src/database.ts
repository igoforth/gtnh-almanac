import { DatabaseSync } from "node:sqlite";

/** Opens a database the way a consumer does (DESIGN §16): read-only, with `node:sqlite`. */
export const openReadOnly = (path: string) =>
	new DatabaseSync(path, { readOnly: true });

/** A pragma that returns one integer, such as `application_id` or `user_version`. */
export function pragmaInt(db: DatabaseSync, name: string): number {
	const row = db.prepare(`PRAGMA ${name}`).get();
	return Number(Object.values(row ?? {})[0]);
}

/** An error's message, cut to one line of bounded length for a public log. */
export function messageOf(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	const line = text.replaceAll(/\s+/g, " ").trim();
	return line.length > 200 ? `${line.slice(0, 200)}...` : line;
}
