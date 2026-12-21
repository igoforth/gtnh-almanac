import { type Release, readCatalog, writeCatalog } from "@gtnh-almanac/catalog";
import { cacheDir, fetchPack, PackChangedError } from "@gtnh-almanac/harness";
import { layout, openStore } from "@gtnh-almanac/store";
import { storeMirror } from "./export.ts";
import { scope } from "./plan.ts";

export interface MirrorOptions {
	catalogDir: string;
	acceptNew?: boolean;
}

/**
 * `almanac mirror`: downloads each side's pack, records its sha256 and size in `catalog/releases.json`, and keeps a
 * copy in the store's `packs/` (DESIGN §11.1, §15.1). A recorded hash that upstream no longer matches fails, unless
 * the owner passes `--accept-new`.
 */
export async function runMirror(
	ids: string[],
	o: MirrorOptions,
): Promise<void> {
	const releases = await readCatalog(o.catalogDir);
	const store = openStore();
	await store.verify();
	const updated = new Map<string, Release>();
	for (const release of scope(releases, ids)) {
		let entry = release;
		for (const side of ["server", "client"] as const) {
			const log = (line: string) =>
				console.log(`${release.id} ${side}:${line}`);
			let fetched: Awaited<ReturnType<typeof fetchPack>>;
			try {
				fetched = await fetchPack(
					entry[side],
					cacheDir(),
					log,
					storeMirror(store, release.id),
				);
			} catch (error) {
				if (!(error instanceof PackChangedError) || !o.acceptNew) throw error;
				log(` ${error.message}; accepting the new file`);
				fetched = await fetchPack(
					{ ...entry[side], size: null, sha256: null },
					cacheDir(),
					log,
				);
			}
			entry = {
				...entry,
				[side]: {
					url: entry[side].url,
					size: fetched.size,
					sha256: fetched.sha256,
				},
			};
			const key = layout.pack(release.id, fetched.sha256);
			if ((await store.head(key)) === null) {
				log(` uploading to ${key}`);
				await store.upload(key, fetched.path);
			}
			log(` ${fetched.size} B, sha256 ${fetched.sha256}`);
		}
		updated.set(release.id, entry);
	}
	const written = await writeCatalog(
		o.catalogDir,
		releases.map((r) => updated.get(r.id) ?? r),
	);
	console.log(
		written
			? `recorded pack hashes in ${o.catalogDir}/releases.json`
			: "the catalog already had these hashes",
	);
}
