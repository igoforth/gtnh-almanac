import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdCompress, createZstdDecompress } from "node:zlib";
import { type BuildReport, parseKeys } from "@gtnh-almanac/build";
import { compareReleases, type Release } from "@gtnh-almanac/catalog";
import type { Baseline, GateResult, RunKeys } from "@gtnh-almanac/gates";
import { parseVersion } from "@gtnh-almanac/schema";
import {
	layout,
	type Pointer,
	readPointer,
	type Store,
	type StoredFile,
} from "@gtnh-almanac/store";

/** `report.json` as published: the build report plus what the gates and the plan need from a baseline later. */
export interface PublishedReport extends BuildReport {
	runKeys: RunKeys;
	userVersion: number;
	gates: GateResult[];
	acknowledgementsHash: string;
	/** The stored files of this build; `keys.jsonl` is stored as is, so it carries no sha256. */
	files?: Record<string, StoredFile>;
}

const hashing = (hash: ReturnType<typeof createHash>) =>
	new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			hash.update(chunk);
			callback(null, chunk);
		},
	});

/** zstd-compresses `path` to `<path>.zst` and returns the compressed file's sha256 and size. */
export async function compress(
	path: string,
): Promise<{ path: string; sha256: string; size: number }> {
	const out = `${path}.zst`;
	const hash = createHash("sha256");
	await pipeline(
		createReadStream(path),
		createZstdCompress(),
		hashing(hash),
		createWriteStream(out),
	);
	return {
		path: out,
		sha256: hash.digest("hex"),
		size: (await stat(out)).size,
	};
}

/** Downloads a stored `.zst` object, checks its sha256, and decompresses it to `path` through `<path>.part`. */
export async function pullFile(
	store: Store,
	file: StoredFile,
	path: string,
): Promise<void> {
	const packed = `${path}.zst.part`;
	await mkdir(dirname(path), { recursive: true });
	if (!(await store.download(file.key, packed)))
		throw new Error(`the store has no ${file.key}`);
	const hash = createHash("sha256");
	await pipeline(
		createReadStream(packed),
		hashing(hash),
		createZstdDecompress(),
		createWriteStream(`${path}.part`),
	);
	const sha256 = hash.digest("hex");
	if (sha256 !== file.sha256)
		throw new Error(
			`${file.key}: sha256 ${sha256}, the pointer records ${file.sha256}`,
		);
	await rename(`${path}.part`, path);
	await rm(packed, { force: true });
}

export async function uploadFile(
	store: Store,
	key: string,
	file: { path: string; sha256: string; size: number },
): Promise<StoredFile> {
	await store.upload(key, file.path);
	return { key, sha256: file.sha256, size: file.size };
}

/** A published build as a gate baseline (S or P), from its report and key file. */
export async function loadBaseline(
	store: Store,
	pointer: Pointer,
): Promise<Baseline | null> {
	const report = await store.get(
		layout.db(pointer.release, pointer.buildKey, "report.json"),
	);
	const keys = await store.get(
		layout.db(pointer.release, pointer.buildKey, "keys.jsonl.zst"),
	);
	if (report === null || keys === null) return null;
	const published = JSON.parse(report.toString("utf8")) as PublishedReport;
	return {
		release: pointer.release,
		runKeys: published.runKeys,
		userVersion: published.userVersion,
		report: published,
		keys: parseKeys(keys),
	};
}

/**
 * `previous_release` (DESIGN §15.3): for a stable, the nearest lower stable; for a beta/RC, the nearest lower
 * release of any channel; for the rolling `daily`, the newest stable, so its changes show what the dev build adds
 * since the last stable. Other labels that are not versions have none.
 */
export function previousRelease(
	releases: readonly Release[],
	release: Release,
): Release | null {
	if (release.channel === "daily")
		return (
			releases
				.filter((r) => r.channel === "stable" && r.status === "active")
				.sort(compareReleases)
				.at(-1) ?? null
		);
	if (parseVersion(release.label) === null) return null;
	const lower = releases
		.filter(
			(r) => parseVersion(r.label) !== null && compareReleases(r, release) < 0,
		)
		.filter((r) => release.channel !== "stable" || r.channel === "stable")
		.sort(compareReleases);
	return lower.at(-1) ?? null;
}

export async function loadPrevious(
	store: Store,
	releases: readonly Release[],
	release: Release,
): Promise<Baseline | null> {
	const previous = previousRelease(releases, release);
	if (previous === null) return null;
	const pointer = await readPointer(store, previous.id);
	return pointer === null ? null : loadBaseline(store, pointer);
}

/** How many replaced builds a pointer keeps for rollback (DESIGN §9.2: the current build plus the two before it). */
export const KEEP_PREVIOUS = 2;
