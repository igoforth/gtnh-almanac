import { createWriteStream } from "node:fs";
import {
	chmod,
	mkdir,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";

const MARKER = ".almanac-unpacked";

/** Unpacks a zip into `dest` (replacing it) unless `dest` already holds this zip's contents. */
export async function unpack(
	zipPath: string,
	sha256: string,
	dest: string,
): Promise<boolean> {
	const marker = join(dest, MARKER);
	if ((await readFile(marker, "utf8").catch(() => null)) === sha256)
		return false;
	await rm(dest, { recursive: true, force: true });
	await mkdir(dest, { recursive: true });

	await extractZip(zipPath, dest);
	await writeFile(marker, sha256);
	return true;
}

/**
 * Extracts a zip into `dest`, keeping the entries `keep` accepts (all by default) and their executable bits.
 * yauzl rejects absolute paths and `..` segments in entry names, so nothing lands outside `dest`.
 */
export async function extractZip(
	zipPath: string,
	dest: string,
	keep: (name: string) => boolean = () => true,
): Promise<void> {
	const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
		yauzl.open(
			zipPath,
			{ lazyEntries: true, validateEntrySizes: true },
			(error, file) => (error ? reject(error) : resolve(file)),
		),
	);
	await new Promise<void>((resolve, reject) => {
		zip.on("error", reject);
		zip.on("end", resolve);
		zip.on("entry", (entry: yauzl.Entry) => {
			const target = join(dest, entry.fileName);
			if (!keep(entry.fileName)) {
				zip.readEntry();
				return;
			}
			if (entry.fileName.endsWith("/")) {
				mkdir(target, { recursive: true }).then(() => zip.readEntry(), reject);
				return;
			}
			zip.openReadStream(entry, (error, stream) => {
				if (error) return reject(error);
				const mode = (entry.externalFileAttributes >>> 16) & 0o777;
				mkdir(dirname(target), { recursive: true })
					.then(() => pipeline(stream, createWriteStream(target)))
					.then(() => (mode & 0o111 ? chmod(target, mode | 0o600) : undefined))
					.then(() => zip.readEntry(), reject);
			});
		});
		zip.readEntry();
	});
	zip.close();
}

/** The directory under `root` (depth ≤ 2) that holds `file`, e.g. the server root with `startserver-java9.sh`. */
export async function findRoot(
	root: string,
	file: string,
	depth = 2,
): Promise<string | null> {
	const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
	if (entries.some((e) => e.isFile() && e.name === file)) return root;
	if (depth === 0) return null;
	for (const e of entries
		.filter((e) => e.isDirectory())
		.sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const found = await findRoot(join(root, e.name), file, depth - 1);
		if (found !== null) return found;
	}
	return null;
}
