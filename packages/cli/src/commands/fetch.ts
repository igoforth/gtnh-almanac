import { readCatalog } from "@gtnh-almanac/catalog";
import { prepareSide } from "@gtnh-almanac/harness";
import { findRelease } from "../release.ts";

export interface FetchOptions {
	catalogDir: string;
	side: "server" | "client" | "both";
}

export async function runFetch(
	id: string,
	{ catalogDir, side }: FetchOptions,
): Promise<void> {
	const release = findRelease(await readCatalog(catalogDir), id);
	for (const s of side === "both" ? (["server", "client"] as const) : [side]) {
		const prepared = await prepareSide(release, s, console.log);
		console.log(
			`${release.id} ${s}: ${prepared.size} B, sha256 ${prepared.sha256}\n  ${prepared.root}`,
		);
	}
}
