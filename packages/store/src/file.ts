import { randomBytes } from "node:crypto";
import {
	constants,
	copyFile,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	rmdir,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { assertKey, assertPrefix, compareKeys, PART } from "./keys.ts";
import type { ObjectInfo, Store } from "./store.ts";

const ABSENT = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);

/** `null` when nothing is at the path; every other error propagates. */
function unlessAbsent<T>(promise: Promise<T>): Promise<T | null> {
	return promise.catch((error: NodeJS.ErrnoException) => {
		if (ABSENT.has(error.code ?? "")) return null;
		throw error;
	});
}

async function fileSize(path: string): Promise<number | null> {
	const s = await unlessAbsent(stat(path));
	return s?.isFile() ? s.size : null;
}

/** Writes through a uniquely named `<path>.<random>.part` and renames it, so readers never see a partial file. */
async function writeAtomic(
	path: string,
	write: (part: string) => Promise<void>,
): Promise<void> {
	const part = `${path}.${randomBytes(6).toString("hex")}${PART}`;
	await mkdir(dirname(path), { recursive: true });
	try {
		await write(part);
		await rename(part, path);
	} catch (error) {
		await rm(part, { force: true });
		throw error;
	}
}

/** Removes `dir` and then its parents, stopping at the first that is not empty and never removing `root`. */
async function removeEmptyDirs(root: string, dir: string): Promise<void> {
	for (let d = dir; d.startsWith(root + sep); d = dirname(d)) {
		try {
			await rmdir(d);
		} catch {
			return;
		}
	}
}

/** The `file:` backend: one plain file per object under a directory, which mirrors the R2 layout (DESIGN §9.2). */
export class FileStore implements Store {
	readonly url: string;
	readonly root: string;

	constructor(dir: string) {
		this.root = resolve(dir);
		this.url = pathToFileURL(this.root).href;
	}

	private path(key: string): string {
		return join(this.root, ...assertKey(key).split("/"));
	}

	async get(key: string): Promise<Buffer | null> {
		return unlessAbsent(readFile(this.path(key)));
	}

	async put(key: string, body: Buffer | string): Promise<void> {
		return writeAtomic(this.path(key), (part) => writeFile(part, body));
	}

	async upload(key: string, path: string): Promise<void> {
		// A reflink where the filesystem has them, a plain copy otherwise.
		return writeAtomic(this.path(key), (part) =>
			copyFile(path, part, constants.COPYFILE_FICLONE),
		);
	}

	async download(key: string, path: string): Promise<boolean> {
		const source = this.path(key);
		if ((await fileSize(source)) === null) return false;
		await mkdir(dirname(resolve(path)), { recursive: true });
		const part = `${path}${PART}`;
		try {
			await copyFile(source, part, constants.COPYFILE_FICLONE);
			await rename(part, path);
			return true;
		} catch (error) {
			await rm(part, { force: true });
			// Deleted between the size check and the copy.
			if ((await fileSize(source)) === null) return false;
			throw error;
		}
	}

	async head(key: string): Promise<ObjectInfo | null> {
		const size = await fileSize(this.path(key));
		return size === null ? null : { key, size };
	}

	async list(prefix: string): Promise<ObjectInfo[]> {
		assertPrefix(prefix);
		// Walk only the deepest directory the prefix names; the rest of the prefix filters names.
		const dir = prefix.slice(0, prefix.lastIndexOf("/") + 1);
		const base = join(this.root, ...dir.split("/").filter(Boolean));
		const entries = await unlessAbsent(
			readdir(base, { recursive: true, withFileTypes: true }),
		);
		if (entries === null) return [];
		const keys = entries
			.filter((e) => e.isFile() && !e.name.endsWith(PART))
			.map((e) =>
				relative(this.root, join(e.parentPath, e.name)).split(sep).join("/"),
			)
			.filter((key) => key.startsWith(prefix));
		const found = await Promise.all(keys.map((key) => this.head(key)));
		return found
			.filter((o): o is ObjectInfo => o !== null)
			.sort((a, b) => compareKeys(a.key, b.key));
	}

	async verify(): Promise<void> {
		await mkdir(this.root, { recursive: true });
	}

	async delete(key: string): Promise<void> {
		const path = this.path(key);
		if ((await fileSize(path)) === null) return;
		await unlessAbsent(unlink(path));
		// Directories are only an artifact of the file backend; drop the ones this delete emptied.
		await removeEmptyDirs(this.root, dirname(path));
	}
}
