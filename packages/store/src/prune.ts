import { mapLimit } from "./dirs.ts";
import { readPointer } from "./documents.ts";
import { compareKeys } from "./keys.ts";
import type { Store } from "./store.ts";

export interface PruneKeep {
	/** `gameKey`s whose `raw/<release>/game/<key>/` stays. */
	rawGame: string[];
	/** `staticKey`s whose `raw/<release>/static/<key>/` stays. */
	rawStatic: string[];
	/** Build keys whose `db/<release>/<key>/` stays. */
	builds: string[];
	/**
	 * Pack sha256s whose `packs/<release>/<sha256>.zip` stays. Given only for a rolling release (`daily`), whose
	 * mirrored packs change week to week; a versioned release keeps every pack it mirrored.
	 */
	packs?: string[];
}

/**
 * Deletes every `raw/<release>/game/<k>/…`, `raw/<release>/static/<k>/…` and `db/<release>/<k>/…` whose `k`
 * is not kept; returns the deleted keys, sorted. The caller chooses what to keep (DESIGN §9.2), and the
 * release's current pointer is always kept as well, so a stale keep list cannot take the live build away.
 * Objects directly under those prefixes, outside a `<k>/` directory, are left alone.
 */
export async function prune(
	store: Store,
	release: string,
	keep: PruneKeep,
): Promise<string[]> {
	const pointer = await readPointer(store, release);
	const groups = [
		{
			prefix: `raw/${release}/game/`,
			keep: [...keep.rawGame, pointer?.gameKey],
		},
		{
			prefix: `raw/${release}/static/`,
			keep: [...keep.rawStatic, pointer?.staticKey],
		},
		{ prefix: `db/${release}/`, keep: [...keep.builds, pointer?.buildKey] },
	];
	const stale: string[] = [];
	if (keep.packs !== undefined) {
		const kept = new Set(
			keep.packs.map((sha) => `packs/${release}/${sha}.zip`),
		);
		for (const { key } of await store.list(`packs/${release}/`))
			if (!kept.has(key)) stale.push(key);
	}
	for (const group of groups) {
		const kept = new Set(group.keep);
		for (const { key } of await store.list(group.prefix)) {
			const rest = key.slice(group.prefix.length);
			const slash = rest.indexOf("/");
			if (slash > 0 && !kept.has(rest.slice(0, slash))) stale.push(key);
		}
	}
	await mapLimit(stale, 8, (key) => store.delete(key));
	return stale.sort(compareKeys);
}
