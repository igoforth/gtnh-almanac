import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { assertPrefix, PART } from "./keys.ts";
import type { Store } from "./store.ts";

/** Transfers in flight at once for the directory helpers. */
const CONCURRENCY = 4;

/** The raw format's completion marker (DESIGN §7): a side counts only when its `done` exists. */
const MARKER = "done";
const isMarker = (key: string) => key === MARKER || key.endsWith(`/${MARKER}`);

/** Runs `fn` over `items` with at most `limit` calls in flight; results keep the input order. */
export async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index] as T);
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, worker),
	);
	return results;
}

/**
 * Runs `fn` over every item, the `done` markers only after every other item finished, so a copy that stops
 * halfway never carries a marker for files it lacks.
 */
async function markersLast<T>(
	items: readonly T[],
	name: (item: T) => string,
	fn: (item: T) => Promise<boolean>,
): Promise<number> {
	const body = items.filter((item) => !isMarker(name(item)));
	const markers = items.filter((item) => isMarker(name(item)));
	const done = [
		...(await mapLimit(body, CONCURRENCY, fn)),
		...(await mapLimit(markers, CONCURRENCY, fn)),
	];
	return done.filter(Boolean).length;
}

/** A prefix that names a directory: `""` (the root) or ending in `/`. */
const directory = (prefix: string) =>
	assertPrefix(prefix === "" || prefix.endsWith("/") ? prefix : `${prefix}/`);

/**
 * Every file under `dir`, as sorted `/`-separated relative paths; `*.part` is skipped. A symlink counts when it
 * points to a file; anything else that is not a directory is an error rather than a silent gap.
 */
async function filesUnder(dir: string): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await readdir(dir, {
		recursive: true,
		withFileTypes: true,
	})) {
		if (entry.isDirectory() || entry.name.endsWith(PART)) continue;
		const path = join(entry.parentPath, entry.name);
		if (!entry.isFile() && !(await stat(path)).isFile())
			throw new Error(`${path} is not a regular file`);
		files.push(relative(dir, path).split(sep).join("/"));
	}
	return files.sort();
}

/**
 * Uploads every file under `dir` to `<prefix><relative path>`; returns how many. Files named `done` go last
 * (DESIGN §7), and `*.part` files, still being written, are skipped.
 */
export async function uploadDir(
	store: Store,
	prefix: string,
	dir: string,
): Promise<number> {
	const base = directory(prefix);
	return markersLast(
		await filesUnder(dir),
		(file) => file,
		async (file) => {
			await store.upload(`${base}${file}`, join(dir, file));
			return true;
		},
	);
}

/** Downloads every object under `prefix` to `<dir>/<relative key>`, `done` markers last; returns how many. */
export async function downloadDir(
	store: Store,
	prefix: string,
	dir: string,
): Promise<number> {
	const base = directory(prefix);
	return markersLast(
		await store.list(base),
		(object) => object.key,
		(object) =>
			store.download(
				object.key,
				join(dir, ...object.key.slice(base.length).split("/")),
			),
	);
}

/** Whether any object exists under the prefix (a plain string prefix, as for `list`). */
export async function prefixExists(
	store: Store,
	prefix: string,
): Promise<boolean> {
	return (await store.list(prefix)).length > 0;
}
