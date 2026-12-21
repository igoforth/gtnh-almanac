/** The suffix of an object still being written. Store keys never end with it, and `list` skips such files. */
export const PART = ".part";

const badSegment = (segment: string) =>
	segment === "" || segment === "." || segment === "..";

const invalid = (what: string, value: string, why: string) =>
	new Error(`invalid store ${what} ${JSON.stringify(value)}: ${why}`);

/**
 * Checks an object key: `/`-separated segments, none empty, `.` or `..`, no NUL, and no `.part` suffix. The
 * same rules hold for every backend, so a key that works on `file:` also works on `r2:` and maps to a path
 * inside the store directory.
 */
export function assertKey(key: string): string {
	if (key.includes("\0")) throw invalid("key", key, "contains NUL");
	if (key.split("/").some(badSegment))
		throw invalid("key", key, "empty, `.` or `..` segment");
	if (key.endsWith(PART))
		throw invalid("key", key, `the ${PART} suffix marks incomplete writes`);
	return key;
}

/**
 * Checks a list prefix. A prefix is a plain string prefix, as in S3 (`db/2.9.3/ab` matches `db/2.9.3/abc/…`),
 * so only its complete segments (those followed by `/`) follow the key rules. `""` lists the whole store.
 */
export function assertPrefix(prefix: string): string {
	if (prefix.includes("\0")) throw invalid("prefix", prefix, "contains NUL");
	if (prefix.split("/").slice(0, -1).some(badSegment))
		throw invalid("prefix", prefix, "empty, `.` or `..` segment");
	return prefix;
}

/** S3's listing order: UTF-8 byte order, which differs from UTF-16 order only past the BMP. */
export function compareKeys(a: string, b: string): number {
	return a === b ? 0 : Buffer.compare(Buffer.from(a), Buffer.from(b));
}
