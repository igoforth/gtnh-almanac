import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { computeChanges, parseKeys, writeChanges } from "@gtnh-almanac/build";
import {
	type Release,
	readCatalog,
	readOverrides,
} from "@gtnh-almanac/catalog";
import {
	layout,
	openStore,
	type Pointer,
	prune,
	readPointer,
	type Store,
	type StoredFile,
	writeIndex,
} from "@gtnh-almanac/store";
import { compress, previousRelease, uploadFile } from "../publish.ts";
import { readTrees, runKeys } from "../runkeys.ts";
import { formatTable } from "../table.ts";

const run = promisify(execFile);

export interface IndexOptions {
	catalogDir: string;
	issues?: boolean;
	prune?: boolean;
}

/** `changes/<release>/<build>--<previous build>.sqlite.zst`, written once per pair (DESIGN §5.4a). */
async function ensureChanges(
	store: Store,
	pointer: Pointer,
	previous: Pointer,
	work: string,
): Promise<StoredFile | null> {
	const key = layout.changes(
		pointer.release,
		pointer.buildKey,
		previous.buildKey,
	);
	const record = `${key}.json`;
	const known = await store.get(record);
	if (known !== null) return JSON.parse(known.toString("utf8")) as StoredFile;
	const current = await store.get(
		layout.db(pointer.release, pointer.buildKey, "keys.jsonl.zst"),
	);
	const before = await store.get(
		layout.db(previous.release, previous.buildKey, "keys.jsonl.zst"),
	);
	if (current === null || before === null) return null;
	const path = join(work, `${pointer.release}.changes.sqlite`);
	const dataset = new Map([
		["release", pointer.release],
		["build_key", pointer.buildKey],
		["previous_release", previous.release],
		["previous_build_key", previous.buildKey],
	]);
	await writeChanges(
		path,
		dataset,
		computeChanges(parseKeys(before), parseKeys(current)),
	);
	const file = await uploadFile(store, key, await compress(path));
	await store.put(record, `${JSON.stringify(file)}\n`);
	return file;
}

/** The `gh` executable; tests point `ALMANAC_GH` at a stub. */
const gh = (args: string[]) => run(process.env.ALMANAC_GH ?? "gh", args);

/** Opens or updates one `export-failure` issue per failing release, and closes the issue of a release that passes. */
async function syncIssues(
	failing: ReadonlyMap<string, string>,
	passing: readonly string[],
): Promise<void> {
	const { stdout } = await gh([
		"issue",
		"list",
		"--label",
		"export-failure",
		"--state",
		"open",
		"--json",
		"number,title",
		"--limit",
		"200",
	]);
	const open = JSON.parse(stdout || "[]") as {
		number: number;
		title: string;
	}[];
	const title = (release: string) => `export failure: ${release}`;
	for (const [release, body] of failing) {
		const existing = open.find((i) => i.title === title(release));
		if (existing === undefined) {
			const createArgs = [
				"issue",
				"create",
				"--title",
				title(release),
				"--label",
				"export-failure",
				"--body",
				body,
			];
			try {
				await gh(createArgs);
			} catch (error) {
				if (!String(error).includes("export-failure")) throw error;
				await gh([
					"label",
					"create",
					"export-failure",
					"--color",
					"B60205",
					"--description",
					"Automated export gate failure",
					"--force",
				]);
				await gh(createArgs);
			}
		} else {
			await gh(["issue", "comment", String(existing.number), "--body", body]);
		}
	}
	for (const release of passing) {
		const existing = open.find((i) => i.title === title(release));
		if (existing !== undefined)
			await gh([
				"issue",
				"close",
				String(existing.number),
				"--comment",
				`${release} published again.`,
			]);
	}
}

/**
 * `almanac index` (DESIGN §13.3 job 4): writes the missing `changes.sqlite` files, rebuilds `index.json` in
 * version order, reports per release, syncs `export-failure` issues and prunes old raw input and builds.
 */
export async function runIndex(o: IndexOptions): Promise<void> {
	const releases = await readCatalog(o.catalogDir);
	const overrides = await readOverrides(o.catalogDir);
	const store = openStore();
	await store.verify();
	const trees = await readTrees();
	const work = await mkdtemp(join(tmpdir(), "almanac-index-"));
	const pointers = new Map<string, Pointer>();
	for (const r of releases) {
		const pointer = await readPointer(store, r.id);
		if (pointer !== null) pointers.set(r.id, pointer);
	}

	const entries = [];
	const failing = new Map<string, string>();
	const passing: string[] = [];
	const rows: string[][] = [];
	for (const release of releases) {
		const pointer = pointers.get(release.id) ?? null;
		const files: Record<string, StoredFile> = { ...(pointer?.files ?? {}) };
		const previous = previousRelease(releases, release);
		const previousPointer =
			previous === null ? null : (pointers.get(previous.id) ?? null);
		if (pointer !== null && previousPointer !== null) {
			const changes = await ensureChanges(
				store,
				pointer,
				previousPointer,
				work,
			);
			if (changes !== null) files["changes.sqlite"] = changes;
		}
		entries.push({
			release: release.id,
			status: release.status,
			reason: release.reason,
			channel: release.channel,
			schema: pointer?.schema ?? null,
			buildKey: pointer?.buildKey ?? null,
			contentHash: pointer?.contentHash ?? null,
			files: pointer === null ? null : files,
		});
		if (release.status !== "active") continue;
		const state = await currentState(store, release, overrides, trees, pointer);
		rows.push([
			release.id,
			state.label,
			pointer?.buildKey.slice(0, 16) ?? "-",
			previousPointer === null ? "-" : (previous?.id ?? "-"),
		]);
		if (state.failing === null) passing.push(release.id);
		else failing.set(release.id, state.failing);
	}
	await writeIndex(store, { releases: entries });

	const table = formatTable(
		["release", "state", "published build", "changes against"],
		rows,
	);
	console.log(table);
	if (process.env.GITHUB_STEP_SUMMARY) {
		await writeFile(
			process.env.GITHUB_STEP_SUMMARY,
			`## index\n\n\`\`\`\n${table}\n\`\`\`\n`,
			{ flag: "a" },
		);
	}
	if (o.issues) await syncIssues(failing, passing);
	if (o.prune) {
		for (const [release, pointer] of pointers) {
			// Keep the raw input behind every build the pointer can roll back to, so a rollback never relaunches the game.
			const builds = [pointer.buildKey, ...pointer.previous];
			const rawGame = new Set([pointer.gameKey]);
			const rawStatic = new Set([pointer.staticKey]);
			for (const build of pointer.previous) {
				const report = await store.get(
					layout.db(release, build, "report.json"),
				);
				if (report === null) continue;
				const { runKeys } = JSON.parse(report.toString("utf8")) as {
					runKeys: { gameKey: string; staticKey: string };
				};
				rawGame.add(runKeys.gameKey);
				rawStatic.add(runKeys.staticKey);
			}
			const entry = releases.find((r) => r.id === release);
			// This commit's build may be rejected so far: its input is what a gate-only publish leaves the release with.
			if (entry?.server.sha256 && entry.client.sha256) {
				const current = runKeys(entry, overrides, trees);
				rawGame.add(current.gameKey);
				rawStatic.add(current.staticKey);
			}
			const packs =
				entry?.channel === "daily"
					? [entry.server.sha256, entry.client.sha256].filter(
							(sha) => sha !== null,
						)
					: undefined;
			const deleted = await prune(store, release, {
				rawGame: [...rawGame],
				rawStatic: [...rawStatic],
				builds,
				...(packs === undefined ? {} : { packs }),
			});
			if (deleted.length > 0)
				console.log(`pruned ${deleted.length} objects of ${release}`);
		}
	}
	await rm(work, { recursive: true, force: true });
}

/** Whether a release's current build (by this commit's run keys) is published, rejected, or missing. */
async function currentState(
	store: Store,
	release: Release,
	overrides: Parameters<typeof runKeys>[1],
	trees: Parameters<typeof runKeys>[2],
	pointer: Pointer | null,
): Promise<{ label: string; failing: string | null }> {
	if (release.server.sha256 === null || release.client.sha256 === null) {
		return {
			label: "not mirrored",
			failing: `${release.id} has no pack hashes in the catalog; run almanac mirror ${release.id}.`,
		};
	}
	const { buildKey } = runKeys(release, overrides, trees);
	if (pointer?.buildKey === buildKey)
		return { label: "published", failing: null };
	const rejected = await store.get(
		layout.rejected(release.id, buildKey, "report.json"),
	);
	if (rejected !== null) {
		const report = JSON.parse(rejected.toString("utf8")) as {
			gates: { gate: string; status: string; summary: string }[];
		};
		const failed = report.gates
			.filter((g) => g.status === "fail")
			.map((g) => `- ${g.gate}: ${g.summary}`);
		return {
			label: "rejected",
			failing: [
				`Build \`${buildKey.slice(0, 16)}\` of ${release.id} failed its gates; the published build stays live.`,
				"",
				...failed,
			].join("\n"),
		};
	}
	return {
		label: "not built",
		failing: `Build \`${buildKey.slice(0, 16)}\` of ${release.id} was not produced; see the export run's log.`,
	};
}
