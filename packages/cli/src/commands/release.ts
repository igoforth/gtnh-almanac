import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { NOTICES } from "@gtnh-almanac/build";
import {
	type IndexEntry,
	openStore,
	readIndex,
	type Store,
	type StoredFile,
} from "@gtnh-almanac/store";
import { z } from "zod";

const run = promisify(execFile);

/** The `gh` executable; tests point `ALMANAC_GH` at a stub. */
const gh = async (args: string[]) =>
	(await run(process.env.ALMANAC_GH ?? "gh", args)).stdout;

const GithubRelease = z.object({
	tagName: z.string(),
	body: z.string(),
	isDraft: z.boolean(),
	assets: z.array(z.object({ name: z.string(), digest: z.string().nullish() })),
});

/** The files a GitHub release carries, by their name in the store's index. */
const ASSETS = [
	["data.sqlite", ".sqlite.zst", "items, recipes, quests and all other text"],
	["images.sqlite", ".images.sqlite.zst", "icons and block textures"],
	["changes.sqlite", ".changes.sqlite.zst", "changes since the release before"],
] as const;

interface Asset {
	name: string;
	about: string;
	file: StoredFile;
}

const sizeOf = (bytes: number) =>
	bytes < 1e6
		? `${Math.ceil(bytes / 1e3)} KB`
		: `${(bytes / 1e6).toFixed(1)} MB`;

export const releaseTag = (release: string): string => `data-${release}`;

function assetsOf(entry: IndexEntry): Asset[] {
	return ASSETS.flatMap(([key, suffix, about]) => {
		const file = entry.files?.[key];
		return file === undefined
			? []
			: [{ name: `gtnh-${entry.release}${suffix}`, about, file }];
	});
}

function notesOf(entry: IndexEntry, assets: readonly Asset[]): string {
	return [
		`Game data of GT New Horizons ${entry.release} as SQLite, read from the running game by gtnh-almanac.`,
		"",
		"| File | Contents | Size | sha256 |",
		"|---|---|---|---|",
		...assets.map(
			(a) =>
				`| \`${a.name}\` | ${a.about} | ${sizeOf(a.file.size)} | \`${a.file.sha256}\` |`,
		),
		"",
		`Decompress with \`zstd -d gtnh-${entry.release}.sqlite.zst\`. A newer build of the same release replaces these files.`,
		"",
		`Build \`${entry.buildKey}\`, schema ${entry.schema}.`,
		"",
		"**Licenses**",
		"",
		...NOTICES.split("\n").map((line) => `- ${line}`),
		"- Changed from the original: the data was extracted from the game and converted to a database. The project's MIT license covers its code only.",
	].join("\n");
}

async function download(
	store: Store,
	asset: Asset,
	dir: string,
): Promise<string> {
	const path = join(dir, asset.name);
	if (!(await store.download(asset.file.key, path)))
		throw new Error(`the store has no ${asset.file.key}`);
	const hash = createHash("sha256");
	await pipeline(createReadStream(path), hash);
	const sha256 = hash.digest("hex");
	if (sha256 !== asset.file.sha256)
		throw new Error(
			`${asset.file.key}: sha256 ${sha256}, the index records ${asset.file.sha256}`,
		);
	return path;
}

const sameText = (a: string, b: string) =>
	a.replaceAll("\r\n", "\n").trim() === b.trim();

/** Brings one GitHub release in line with the published build. The notes go last, so an interrupted run is redone. */
async function syncRelease(
	store: Store,
	entry: IndexEntry,
	existing: z.infer<typeof GithubRelease> | null,
	latest: boolean,
): Promise<"created" | "updated" | "current"> {
	const tag = releaseTag(entry.release);
	const assets = assetsOf(entry);
	const notes = notesOf(entry, assets);
	const uploaded = new Map(existing?.assets.map((a) => [a.name, a.digest]));
	const changed = assets.filter(
		(a) => uploaded.get(a.name) !== `sha256:${a.file.sha256}`,
	);
	const wanted = new Set(assets.map((a) => a.name));
	const stale = [...uploaded.keys()].filter((name) => !wanted.has(name));
	if (
		existing !== null &&
		!existing.isDraft &&
		changed.length === 0 &&
		stale.length === 0 &&
		sameText(existing.body, notes)
	)
		return "current";

	const dir = await mkdtemp(join(tmpdir(), "almanac-release-"));
	try {
		const notesFile = join(dir, "notes.md");
		await writeFile(notesFile, `${notes}\n`);
		if (existing === null)
			await gh([
				"release",
				"create",
				tag,
				"--draft",
				"--title",
				`GTNH ${entry.release} data`,
				"--notes-file",
				notesFile,
			]);
		for (const asset of changed) {
			const path = await download(store, asset, dir);
			await gh(["release", "upload", tag, path, "--clobber"]);
			await rm(path);
		}
		for (const name of stale)
			await gh(["release", "delete-asset", tag, name, "--yes"]);
		await gh([
			"release",
			"edit",
			tag,
			"--draft=false",
			`--latest=${latest}`,
			"--notes-file",
			notesFile,
		]);
		return existing === null ? "created" : "updated";
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/**
 * `almanac release` (DESIGN §9.4): one GitHub release per active stable release, holding its published databases.
 * A release that already carries the current build is left alone.
 */
export async function runRelease(o: { dryRun?: boolean }): Promise<void> {
	const store = openStore();
	await store.verify();
	const index = await readIndex(store);
	// The index is in version order, so the last entry is the newest release.
	const entries = (index?.releases ?? []).filter(
		(e) =>
			e.status === "active" &&
			e.channel === "stable" &&
			e.files?.["data.sqlite"] !== undefined,
	);
	if (o.dryRun) {
		for (const entry of entries)
			console.log(
				`${releaseTag(entry.release)}\n\n${notesOf(entry, assetsOf(entry))}\n`,
			);
		return;
	}
	const listed = z
		.array(z.object({ tagName: z.string() }))
		.parse(
			JSON.parse(
				await gh(["release", "list", "--limit", "1000", "--json", "tagName"]),
			),
		);
	const tags = new Set(listed.map((r) => r.tagName));
	for (const entry of entries) {
		const tag = releaseTag(entry.release);
		const existing = tags.has(tag)
			? GithubRelease.parse(
					JSON.parse(
						await gh([
							"release",
							"view",
							tag,
							"--json",
							"tagName,body,isDraft,assets",
						]),
					),
				)
			: null;
		const outcome = await syncRelease(
			store,
			entry,
			existing,
			entry === entries.at(-1),
		);
		console.log(`${tag}: ${outcome}, build ${entry.buildKey?.slice(0, 16)}`);
	}
}
