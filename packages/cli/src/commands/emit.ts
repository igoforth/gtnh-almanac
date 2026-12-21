import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { cacheDir } from "@gtnh-almanac/harness";
import { type EmitSummary, emitPackdata } from "@gtnh-almanac/packdata";
import { openStore, readIndex, type StoredFile } from "@gtnh-almanac/store";
import { pullFile } from "../publish.ts";

export interface EmitPackdataOptions {
	out: string;
	nameLang: string;
	from?: string;
}

/**
 * The images database next to a data database: `X.images.sqlite` beside `X.sqlite`, as `almanac pull --images`
 * names it, or `images.sqlite` beside a build's `data.sqlite`.
 */
export function imagesBeside(dataPath: string): string | null {
	const candidates = [
		dataPath.replace(/(\.sqlite)?$/, ".images.sqlite"),
		...(basename(dataPath) === "data.sqlite"
			? [join(dirname(dataPath), "images.sqlite")]
			: []),
	];
	return candidates.find((path) => existsSync(path)) ?? null;
}

/** Downloads a stored file into the cache unless an earlier pull left it there; verified by `pullFile`. */
async function cached(
	store: ReturnType<typeof openStore>,
	file: StoredFile,
	path: string,
): Promise<void> {
	if (existsSync(path)) return;
	await pullFile(store, file, path);
	await rm(`${path}.zst.part`, { force: true });
}

/** The release's published build in `$ALMANAC_CACHE/pulled/<buildKey>/`, pulled when it is not there yet. */
async function pulled(
	release: string,
): Promise<{ dataPath: string; imagesPath: string | null }> {
	const store = openStore();
	await store.verify();
	const index = await readIndex(store);
	const entry = index?.releases.find((r) => r.release === release);
	const data = entry?.files?.["data.sqlite"];
	if (entry?.buildKey == null || data === undefined)
		throw new Error(`${release} has no published build in ${store.url}`);
	const dir = join(cacheDir(), "pulled", entry.buildKey);
	const dataPath = join(dir, "data.sqlite");
	await cached(store, data, dataPath);
	const images = entry.files?.["images.sqlite"];
	if (images === undefined) return { dataPath, imagesPath: null };
	const imagesPath = join(dir, "images.sqlite");
	await cached(store, images, imagesPath);
	return { dataPath, imagesPath };
}

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function report(summary: EmitSummary, out: string): void {
	console.log(
		`${summary.release}: build ${(summary.buildKey ?? "unknown").slice(0, 16)}, content ${summary.contentHash.slice(0, 16)}, names ${summary.nameLang} -> ${out}`,
	);
	const sheets = summary.files.filter((f) =>
		/^icons\/icons-\d+\.png$/.test(f.file),
	);
	for (const f of summary.files) {
		if (sheets.includes(f)) continue;
		console.log(
			`  ${f.file.padEnd(20)} ${String(f.rows).padStart(8)} rows  ${megabytes(f.bytes).padStart(9)}`,
		);
	}
	if (sheets.length > 0)
		console.log(
			`  ${"icons/icons-*.png".padEnd(20)} ${String(sheets.length).padStart(8)} sheets ${megabytes(sheets.reduce((n, f) => n + f.bytes, 0)).padStart(9)}`,
		);
	for (const s of summary.skipped)
		console.log(`  skipped ${s.file}: ${s.reason}`);
	for (const file of summary.kept)
		console.log(`  kept ${file}: already in ${out}, not written by this emit`);
	for (const note of summary.notes) console.log(`  note: ${note}`);
}

/**
 * `almanac emit packdata`: alu's `brain/packdata/*` files from a release's published databases (DESIGN §16).
 * Needs only the store's credentials: no Java and no game.
 */
export async function runEmitPackdata(
	release: string,
	o: EmitPackdataOptions,
): Promise<void> {
	const { dataPath, imagesPath } =
		o.from === undefined
			? await pulled(release)
			: { dataPath: o.from, imagesPath: imagesBeside(o.from) };
	const summary = emitPackdata({
		dataPath,
		imagesPath,
		outDir: o.out,
		nameLang: o.nameLang,
		release,
	});
	report(summary, o.out);
}
