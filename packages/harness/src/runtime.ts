import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { access, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Log } from "./fetch.ts";
import type {
	AssetIndexRef,
	LaunchSpec,
	Patch,
	ResolvedLibrary,
} from "./prism.ts";
import { extractZip } from "./unpack.ts";

// The Mojang runtime of a client launch (DESIGN §11.4 step 2): libraries, the client jar and the assets, verified by
// sha1 where the launch description gives one and cached under `$ALMANAC_CACHE/mojang`, shared across releases.

export const MOJANG_MANIFEST =
	"https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
export const ASSET_HOST = "https://resources.download.minecraft.net/";
export const PRISM_META = "https://meta.prismlauncher.org/v1/";

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sizeOf = (path: string) =>
	stat(path).then(
		(s) => s.size,
		() => null,
	);

export interface Expected {
	sha1: string | null;
	size: number | null;
}

class Mismatch extends Error {}

/** A server error or a rate limit, with the wait the server asked for, if it named one. */
class Busy extends Error {
	readonly retryAfterMs: number;

	constructor(status: number, retryAfter: string | null) {
		super(`HTTP ${status}`);
		const seconds = Number(retryAfter);
		this.retryAfterMs = Number.isFinite(seconds) ? seconds * 1_000 : 0;
	}
}

/** The longest wait between two rounds, whatever a server asks for. */
const MAX_WAIT_MS = 60_000;

/**
 * Downloads `dest` from the first URL that serves the expected bytes; a file already in place with the expected
 * size is kept. Each body streams through sha1 into `<dest>.part` and is renamed only after it checks out. A URL
 * that answers with an error status or the wrong bytes is dropped. One that is busy or drops the connection gets
 * another try after every other URL had its turn, over up to `attempts` rounds with a growing wait between them.
 * Returns the URL used, or null for a file that was already there.
 */
export async function fetchVerified(
	urls: readonly string[],
	dest: string,
	expected: Expected,
	attempts = 4,
): Promise<string | null> {
	const have = await sizeOf(dest);
	if (have !== null && (expected.size === null || have === expected.size))
		return null;
	if (urls.length === 0) throw new Error(`${dest} is missing and has no URL`);
	await mkdir(dirname(dest), { recursive: true });
	const part = `${dest}.part`;
	const errors = new Map<string, string>();
	let open = [...urls];
	for (let round = 1; open.length > 0 && round <= attempts; round++) {
		const again: string[] = [];
		let wait = 1_000 * 4 ** (round - 1);
		for (const url of open) {
			try {
				await downloadOnce(url, part, expected);
				await rename(part, dest);
				return url;
			} catch (error) {
				await rm(part, { force: true });
				errors.set(url, (error as Error).message);
				if (error instanceof Mismatch) continue;
				again.push(url);
				if (error instanceof Busy) wait = Math.max(wait, error.retryAfterMs);
			}
		}
		open = again;
		if (open.length > 0 && round < attempts)
			await sleep(Math.min(wait, MAX_WAIT_MS));
	}
	const lines = [...errors].map(([url, message]) => `${url}: ${message}`);
	throw new Error(`could not fetch ${dest}:\n  ${lines.join("\n  ")}`);
}

async function downloadOnce(
	url: string,
	part: string,
	expected: Expected,
): Promise<void> {
	const response = await fetch(url, { redirect: "follow" });
	if (!response.ok || response.body === null) {
		await response.body?.cancel();
		// A server error or rate limit may pass; any other status is this URL's answer.
		if (response.status >= 500 || response.status === 429)
			throw new Busy(response.status, response.headers.get("retry-after"));
		throw new Mismatch(`HTTP ${response.status}`);
	}
	const hash = createHash("sha1");
	let size = 0;
	await pipeline(
		Readable.fromWeb(response.body),
		new Transform({
			transform(chunk: Buffer, _encoding, callback) {
				hash.update(chunk);
				size += chunk.length;
				callback(null, chunk);
			},
		}),
		createWriteStream(part),
	);
	if (expected.size !== null && size !== expected.size)
		throw new Mismatch(`${size} B, expected ${expected.size} B`);
	const sha1 = hash.digest("hex");
	if (expected.sha1 !== null && sha1 !== expected.sha1)
		throw new Mismatch(`sha1 ${sha1}, expected ${expected.sha1}`);
}

/** Runs `work` over `items` with at most `limit` in flight. */
async function pool<T>(
	items: readonly T[],
	limit: number,
	work: (item: T) => Promise<unknown>,
): Promise<void> {
	let next = 0;
	const lanes = Array.from(
		{ length: Math.min(limit, items.length) },
		async () => {
			while (next < items.length) await work(items[next++] as T);
		},
	);
	await Promise.all(lanes);
}

async function fetchJson<T>(
	url: string,
	dest: string,
	expected: Expected,
): Promise<T> {
	await fetchVerified([url], dest, expected);
	return JSON.parse(await readFile(dest, "utf8")) as T;
}

/**
 * A component that the instance lists without a patch file, from Prism's meta server, as Prism itself resolves it.
 * Cached under `<cache>/mojang/meta/<uid>/<version>.json`.
 */
export function prismMetaPatch(cache: string, meta = PRISM_META) {
	return async (uid: string, version: string | null): Promise<Patch> => {
		if (version === null)
			throw new Error(
				`mmc-pack.json lists ${uid} without a version or a patch file`,
			);
		return fetchJson<Patch>(
			`${meta}${uid}/${version}.json`,
			join(cache, "mojang", "meta", uid, `${version}.json`),
			{ sha1: null, size: null },
		);
	};
}

interface MojangVersion {
	downloads: { client: { url: string; sha1: string; size: number } };
	assetIndex: AssetIndexRef;
}

/** The client jar and asset index from Mojang's version manifest, for a launch description that names neither. */
async function mojangVersion(
	cache: string,
	version: string,
): Promise<MojangVersion> {
	const response = await fetch(MOJANG_MANIFEST);
	if (!response.ok)
		throw new Error(`GET ${MOJANG_MANIFEST}: HTTP ${response.status}`);
	const manifest = (await response.json()) as {
		versions: { id: string; url: string; sha1: string }[];
	};
	const entry = manifest.versions.find((v) => v.id === version);
	if (entry === undefined)
		throw new Error(`Mojang's version manifest has no ${version}`);
	return fetchJson<MojangVersion>(
		entry.url,
		join(cache, "mojang", "versions", `${version}.json`),
		{ sha1: entry.sha1, size: null },
	);
}

export interface Runtime {
	/** The classpath in launch order, the client jar last. */
	classpath: string[];
	nativeJars: { path: string; exclude: string[] }[];
	assetsDir: string;
	assetIndex: string;
}

/**
 * Makes everything a launch description needs present and verified: libraries (pack-local ones from the instance's
 * `libraries/`), native jars, the client jar, the asset index and its objects.
 */
export async function prepareRuntime(
	spec: LaunchSpec,
	instanceRoot: string,
	cache: string,
	log: Log,
): Promise<Runtime> {
	const root = join(cache, "mojang");
	const libraries = join(root, "libraries");
	const assetsDir = join(root, "assets");

	let mainJar = spec.mainJar;
	let assetIndex = spec.assetIndex;
	if (mainJar === null || assetIndex === null) {
		if (spec.minecraftVersion === null)
			throw new Error(
				"the instance names no client jar or asset index, and no net.minecraft version to look them up by",
			);
		const version = await mojangVersion(cache, spec.minecraftVersion);
		mainJar ??= {
			name: `com.mojang:minecraft:${spec.minecraftVersion}:client`,
			path: `com/mojang/minecraft/${spec.minecraftVersion}/minecraft-${spec.minecraftVersion}-client.jar`,
			local: false,
			urls: [version.downloads.client.url],
			sha1: version.downloads.client.sha1,
			size: version.downloads.client.size,
			exclude: [],
		};
		assetIndex ??= version.assetIndex;
	}

	const where = (lib: ResolvedLibrary) =>
		lib.local
			? join(instanceRoot, "libraries", lib.path)
			: join(libraries, lib.path);
	const files = [...spec.libraries, ...spec.natives, mainJar];
	let fetched = 0;
	await pool(files, 8, async (lib) => {
		if (lib.local) {
			if (!(await exists(where(lib))))
				throw new Error(
					`${lib.name} is a pack-local library, and ${where(lib)} is missing`,
				);
			return;
		}
		if ((await fetchVerified(lib.urls, where(lib), lib)) !== null) fetched++;
	});

	const index = await fetchJson<{
		objects: Record<string, { hash: string; size: number }>;
	}>(assetIndex.url, join(assetsDir, "indexes", `${assetIndex.id}.json`), {
		sha1: assetIndex.sha1 ?? null,
		size: assetIndex.size ?? null,
	});
	const objects = [
		...new Map(Object.values(index.objects).map((o) => [o.hash, o])).values(),
	];
	let assets = 0;
	await pool(objects, 16, async ({ hash, size }) => {
		const rel = `${hash.slice(0, 2)}/${hash}`;
		const got = await fetchVerified(
			[`${ASSET_HOST}${rel}`],
			join(assetsDir, "objects", rel),
			{ sha1: hash, size },
		);
		if (got !== null) assets++;
	});
	log(
		`  client runtime: ${files.length} libraries (${fetched} downloaded), ${objects.length} assets (${assets} downloaded)`,
	);

	return {
		classpath: [...spec.libraries.map(where), where(mainJar)],
		nativeJars: spec.natives.map((n) => ({
			path: where(n),
			exclude: n.exclude,
		})),
		assetsDir,
		assetIndex: assetIndex.id,
	};
}

/** Extracts native jars into a fresh `dest`, leaving out each jar's excluded prefixes (DESIGN §11.4 step 2). */
export async function extractNatives(
	jars: Runtime["nativeJars"],
	dest: string,
): Promise<void> {
	await rm(dest, { recursive: true, force: true });
	await mkdir(dest, { recursive: true });
	for (const jar of jars)
		await extractZip(
			jar.path,
			dest,
			(name) => !jar.exclude.some((prefix) => name.startsWith(prefix)),
		);
}
