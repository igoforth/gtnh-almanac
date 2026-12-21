import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readCatalog } from "@gtnh-almanac/catalog";
import { type Acknowledgement, acknowledgementsFor } from "@gtnh-almanac/gates";
import {
	layout,
	openStore,
	type Pointer,
	readPointer,
	type StoredFile,
	writePointer,
} from "@gtnh-almanac/store";
import { KEEP_PREVIOUS, type PublishedReport } from "../publish.ts";
import { findRelease } from "../release.ts";
import { headCommit } from "../runkeys.ts";
import { runIndex } from "./index.ts";

export interface PromoteOptions {
	catalogDir: string;
	/** Why a rejected build is acceptable; required to promote one. */
	reason?: string;
}

/**
 * `almanac promote <release> <buildKey>`: the only other way a pointer moves (DESIGN §14). A build in the
 * pointer's history is a rollback. A build in `rejected/` is a reviewed promotion: its files move to `db/`, and
 * its gate failures are written to `catalog/acknowledged.json`, to be committed with the reason.
 */
export async function runPromote(
	id: string,
	buildKey: string,
	o: PromoteOptions,
): Promise<void> {
	const release = findRelease(await readCatalog(o.catalogDir), id);
	const store = openStore();
	await store.verify();
	const pointer = await readPointer(store, release.id);
	if (pointer?.buildKey === buildKey) {
		console.log(`${release.id} already points at ${buildKey}`);
		return;
	}

	let report: PublishedReport;
	const published = await store.get(
		layout.db(release.id, buildKey, "report.json"),
	);
	if (published !== null) {
		report = JSON.parse(published.toString("utf8")) as PublishedReport;
	} else {
		const rejected = await store.get(
			layout.rejected(release.id, buildKey, "report.json"),
		);
		if (rejected === null)
			throw new Error(
				`${release.id} has no build ${buildKey} in db/ or rejected/`,
			);
		if (o.reason === undefined)
			throw new Error(
				"promoting a rejected build needs --reason, which goes into catalog/acknowledged.json",
			);
		report = JSON.parse(rejected.toString("utf8")) as PublishedReport;
		const data = report.files?.["data.sqlite"];
		const keys = report.files?.["keys.jsonl"];
		if (data === undefined || keys === undefined)
			throw new Error(`rejected build ${buildKey} lacks its files`);
		const copy = async (from: string, to: string) => {
			const body = await store.get(from);
			if (body === null) throw new Error(`the store has no ${from}`);
			await store.put(to, body);
		};
		const dataKey = layout.db(release.id, buildKey, "data.sqlite.zst");
		await copy(data.key, dataKey);
		await copy(keys.key, layout.db(release.id, buildKey, "keys.jsonl.zst"));
		const images = report.files?.["images.sqlite"];
		const promotedFiles: Record<string, StoredFile> = {
			"data.sqlite": { ...data, key: dataKey },
		};
		if (images !== undefined) {
			const imagesKey = layout.db(release.id, buildKey, "images.sqlite.zst");
			await copy(images.key, imagesKey);
			promotedFiles["images.sqlite"] = { ...images, key: imagesKey };
		}
		report = { ...report, files: promotedFiles };
		await store.put(
			layout.db(release.id, buildKey, "report.json"),
			`${JSON.stringify(report, null, 2)}\n`,
		);

		const path = join(o.catalogDir, "acknowledged.json");
		const acknowledged = JSON.parse(
			await readFile(path, "utf8"),
		) as Acknowledgement[];
		const added = acknowledgementsFor(
			release.id,
			report.gates,
			o.reason,
			buildKey,
		);
		await writeFile(
			path,
			`${JSON.stringify([...acknowledged, ...added], null, 2)}\n`,
		);
		console.log(
			`added ${added.length} acknowledgements to ${path}; commit them with this promotion`,
		);
	}

	const data = report.files?.["data.sqlite"];
	if (data === undefined)
		throw new Error(`build ${buildKey} has no data.sqlite record`);
	const next: Pointer = {
		release: release.id,
		schema: report.userVersion,
		buildKey,
		gameKey: report.runKeys.gameKey,
		staticKey: report.runKeys.staticKey,
		contentHash: report.contentHash,
		tableHashes: report.tableHashes,
		files: Object.fromEntries(
			Object.entries(report.files ?? {}).filter(
				([name]) => name !== "keys.jsonl",
			),
		),
		commit: await headCommit(),
		builtAt: new Date().toISOString(),
		runner: "promote",
		previous:
			pointer === null
				? []
				: [pointer.buildKey, ...pointer.previous]
						.filter((k) => k !== buildKey)
						.slice(0, KEEP_PREVIOUS),
	};
	await writePointer(store, next);
	console.log(`${release.id} now points at ${buildKey}`);
	// `pull` reads index.json, so a promotion refreshes it rather than waiting for the next index job.
	await runIndex({ catalogDir: o.catalogDir });
}
