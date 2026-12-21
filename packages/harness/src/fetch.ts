import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Pack } from "@gtnh-almanac/catalog";

export interface FetchedPack {
	url: string;
	path: string;
	sha256: string;
	size: number;
}

export class PackChangedError extends Error {
	override name = "PackChangedError";
}

export type Log = (line: string) => void;

const sizeOf = (path: string) =>
	stat(path).then(
		(s) => s.size,
		() => null,
	);
const MiB = (n: number) => `${(n / 2 ** 20).toFixed(0)} MiB`;

async function hashFile(
	path: string,
	hash: ReturnType<typeof createHash>,
): Promise<void> {
	for await (const chunk of createReadStream(path))
		hash.update(chunk as Buffer);
}

/**
 * Downloads a pack zip into `<cache>/packs/<sha256>.zip`, resuming with `Range` (DESIGN §11.1), and checks it
 * against the catalog's recorded size and sha256. A recorded hash that no longer matches is "upstream file
 * changed": the new bytes are kept under their own hash and the error names both.
 */
/** Copies a mirrored pack (`packs/<release>/<sha256>.zip` in the store) to `path`; `false` when the store has none. */
export type Mirror = (sha256: string, path: string) => Promise<boolean>;

export async function fetchPack(
	pack: Pack,
	cache: string,
	log: Log,
	mirror?: Mirror,
): Promise<FetchedPack> {
	const packs = join(cache, "packs");
	if (mirror !== undefined && pack.sha256 !== null) {
		const path = join(packs, `${pack.sha256}.zip`);
		if ((await sizeOf(path)) === null) {
			await mkdir(packs, { recursive: true });
			if (await mirror(pack.sha256, path))
				log(`  copied ${pack.sha256.slice(0, 12)}… from the store mirror`);
		}
	}
	return fetchFile(pack, packs, ".zip", log);
}

/** A download into `<dir>/<sha256><ext>`, resumed and verified as for packs. */
export async function fetchFile(
	pack: Pick<Pack, "url" | "size" | "sha256">,
	packs: string,
	ext: string,
	log: Log,
	attempts = 5,
): Promise<FetchedPack> {
	// Before `almanac mirror` records a hash, the cache remembers which file a URL gave last time.
	const urlRecord = join(
		packs,
		"urls",
		createHash("sha256").update(pack.url).digest("hex").slice(0, 16),
	);
	const known =
		pack.sha256 ??
		(await readFile(urlRecord, "utf8").then(
			(t) => t.trim(),
			() => null,
		));
	if (known !== null) {
		const cached = join(packs, `${known}${ext}`);
		const size = await sizeOf(cached);
		if (size !== null && (pack.size === null || size === pack.size))
			return { url: pack.url, path: cached, sha256: known, size };
	}
	await mkdir(join(packs, "partial"), { recursive: true });
	const part = join(
		packs,
		"partial",
		`${createHash("sha256").update(pack.url).digest("hex").slice(0, 16)}.part`,
	);

	for (let attempt = 1; ; attempt++) {
		try {
			await download(pack.url, part, log);
			break;
		} catch (error) {
			if (attempt >= attempts) throw error;
			log(
				`  download interrupted (${(error as Error).message}); resuming, attempt ${attempt + 1} of ${attempts}`,
			);
		}
	}

	const hash = createHash("sha256");
	await hashFile(part, hash);
	const sha256 = hash.digest("hex");
	const size = (await sizeOf(part)) ?? 0;
	const path = join(packs, `${sha256}${ext}`);
	await rename(part, path);
	await mkdir(join(packs, "urls"), { recursive: true });
	await writeFile(urlRecord, `${sha256}\n`);
	if (pack.size !== null && size !== pack.size) {
		throw new PackChangedError(
			`upstream file changed: ${pack.url} is ${size} B, the catalog records ${pack.size} B`,
		);
	}
	if (pack.sha256 !== null && sha256 !== pack.sha256) {
		throw new PackChangedError(
			`upstream file changed: ${pack.url} has sha256 ${sha256}, the catalog records ${pack.sha256}`,
		);
	}
	return { url: pack.url, path, sha256, size };
}

async function download(url: string, part: string, log: Log): Promise<void> {
	const have = (await sizeOf(part)) ?? 0;
	const response = await fetch(url, {
		headers: have > 0 ? { range: `bytes=${have}-` } : {},
	});
	if (response.status === 416) return;
	if (!response.ok || response.body === null)
		throw new Error(`GET ${url}: HTTP ${response.status}`);
	const resumed = response.status === 206;
	if (!resumed && have > 0) await rm(part);
	const total =
		Number(response.headers.get("content-length") ?? 0) + (resumed ? have : 0);
	log(
		`  ${resumed ? "resuming" : "downloading"} ${url} (${MiB(total)}${resumed ? `, ${MiB(have)} already here` : ""})`,
	);

	let done = resumed ? have : 0;
	let reported = 0;
	const progress = new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			done += chunk.length;
			if (total > 0 && done - reported >= total / 10) {
				reported = done;
				log(`  ${Math.round((100 * done) / total)}%`);
			}
			callback(null, chunk);
		},
	});
	await pipeline(
		Readable.fromWeb(response.body),
		progress,
		createWriteStream(part, { flags: resumed ? "a" : "w" }),
	);
}
