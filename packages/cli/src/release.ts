import type { Release } from "@gtnh-almanac/catalog";

export function findRelease(releases: readonly Release[], id: string): Release {
	const release = releases.find((r) => r.id === id || r.label === id);
	if (release === undefined) throw new Error(`no release ${id} in the catalog`);
	return release;
}
