import { openStore, readIndex } from "@gtnh-almanac/store";
import { pullFile } from "../publish.ts";

export interface PullOptions {
	out: string;
	images?: boolean;
	changes?: boolean;
}

/**
 * `almanac pull`: the consumer download (DESIGN §16). Reads `index.json`, downloads the release's
 * `data.sqlite.zst`, checks the sha256 the pointer recorded, and decompresses it through `<out>.part`.
 */
export async function runPull(release: string, o: PullOptions): Promise<void> {
	const store = openStore();
	await store.verify();
	const index = await readIndex(store);
	const entry = index?.releases.find((r) => r.release === release);
	const data = entry?.files?.["data.sqlite"];
	if (entry === undefined || data === undefined)
		throw new Error(`${release} has no published build in ${store.url}`);
	await pullFile(store, data, o.out);
	console.log(
		`${release}: build ${entry.buildKey?.slice(0, 16)}, schema ${entry.schema} -> ${o.out}`,
	);
	if (o.images) {
		const images = entry.files?.["images.sqlite"];
		if (images === undefined)
			throw new Error(`${release} has no images.sqlite`);
		const path = o.out.replace(/(\.sqlite)?$/, ".images.sqlite");
		await pullFile(store, images, path);
		console.log(`  images -> ${path}`);
	}
	const changes = entry.files?.["changes.sqlite"];
	if (o.changes) {
		if (changes === undefined)
			throw new Error(`${release} has no changes.sqlite yet`);
		const path = o.out.replace(/(\.sqlite)?$/, ".changes.sqlite");
		await pullFile(store, changes, path);
		console.log(`  changes -> ${path}`);
	}
}
