import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";
import { cacheDir, fetchVerified } from "@gtnh-almanac/harness";
import { compareStrings, raw } from "@gtnh-almanac/schema";
import { readGuide } from "./guide.ts";
import { type MinecraftJar, minecraftJar } from "./minecraft.ts";
import { readQuestBook } from "./quests.ts";
import { readTextures, type TextureSource } from "./textures.ts";
import { writeZip, Zip } from "./zip.ts";

export type Log = (line: string) => void;

export interface ReadStaticOptions {
	release: string;
	/** `tree(packages/static)`, recorded in run.json (DESIGN §10). */
	tree: string;
	/**
	 * The vanilla client jar, for the vanilla block textures. Its sha1 must be the one the pack's `net.minecraft`
	 * patch names. Without it `textures` is `partial`: only the vanilla textures some mod ships are present.
	 */
	minecraftJar?: string | null;
	/** The client zip's sha256 when the caller has already verified it; computed otherwise. */
	clientSha256?: string;
	log?: Log;
}

const hashFile = async (path: string, algorithm: "sha1" | "sha256") => {
	const hash = createHash(algorithm);
	for await (const chunk of createReadStream(path))
		hash.update(chunk as Buffer);
	return hash.digest("hex");
};

/** Writes `name` in `dir` through `<name>.part` and a rename, so a half-written file is never read (DESIGN §7). */
async function put(
	dir: string,
	name: string,
	bytes: Buffer | string,
): Promise<void> {
	const path = join(dir, name);
	await writeFile(`${path}.part`, bytes);
	await rename(`${path}.part`, path);
}

const jsonl = (records: readonly unknown[]) =>
	gzipSync(
		Buffer.from(records.map((r) => `${JSON.stringify(r)}\n`).join(""), "utf8"),
	);

interface Outcome {
	rows: number;
	notes: string[];
	partial: boolean;
}

async function collector(
	id: raw.RawStaticCollectorId,
	log: Log,
	work: () => Promise<Outcome | { absent: string }>,
): Promise<raw.RunCollector> {
	const started = performance.now();
	const ms = () => Math.round(performance.now() - started);
	try {
		const result = await work();
		const row: raw.RunCollector =
			"absent" in result
				? { id, status: "absent", rows: 0, ms: ms(), notes: [result.absent] }
				: {
						id,
						status: result.partial ? "partial" : "complete",
						rows: result.rows,
						ms: ms(),
						notes: result.notes,
					};
		log(
			`  static ${id}: ${row.status}, ${row.rows} rows in ${(row.ms / 1000).toFixed(1)} s`,
		);
		return row;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		log(`  static ${id}: failed: ${message}`);
		return { id, status: "failed", rows: 0, ms: ms(), notes: [message] };
	}
}

/**
 * Reads the client pack zip into the static raw directory `outDir` (DESIGN §3 stage 4, §7): the quest book, the
 * guide and the block textures, then `run.json`, then `done`. `outDir` is replaced. Each collector's outcome is
 * its status; the run itself is `ok` once every collector has reported. The output is a function of the zip,
 * the vanilla jar it names, and this package's code.
 */
export async function readStatic(
	clientZip: string,
	outDir: string,
	options: ReadStaticOptions,
): Promise<raw.StaticRun> {
	const log = options.log ?? (() => {});
	const startedAt = new Date().toISOString();
	await rm(outDir, { recursive: true, force: true });
	await mkdir(outDir, { recursive: true });
	const zip = await Zip.open(clientZip);
	try {
		const spec = await minecraftJar(zip);
		let minecraft: raw.StaticRun["minecraft"] = null;
		if (options.minecraftJar) {
			const sha1 = await hashFile(options.minecraftJar, "sha1");
			if (spec !== null && sha1 !== spec.sha1)
				throw new Error(
					`${options.minecraftJar} has sha1 ${sha1}; the pack names ${spec.name} with sha1 ${spec.sha1}`,
				);
			minecraft = { name: spec?.name ?? basename(options.minecraftJar), sha1 };
		}

		const collectors: raw.RunCollector[] = [];
		collectors.push(
			await collector("quests", log, async () => {
				const book = await readQuestBook(zip);
				if (book === null)
					return {
						absent:
							"the pack has no config/betterquesting/DefaultQuests quest book",
					};
				const files = raw.RAW_STATIC_COLLECTORS.quests;
				await put(outDir, `${files.file}.gz`, jsonl(book.quests));
				await put(
					outDir,
					files.lines,
					`${JSON.stringify({ lines: book.lines })}\n`,
				);
				return {
					rows: book.quests.length,
					notes: [
						`${book.quests.length} quests in ${book.lines.length} chapters`,
						...book.notes,
					],
					partial: book.partial,
				};
			}),
		);
		collectors.push(
			await collector("guide", log, async () => {
				const guide = await readGuide(zip);
				if (guide === null)
					return {
						absent: "the pack has no guide pack (config/guidenh/*.zip)",
					};
				await put(
					outDir,
					`${raw.RAW_STATIC_COLLECTORS.guide.file}.gz`,
					jsonl(guide.pages),
				);
				return {
					rows: guide.pages.length,
					notes: guide.notes,
					partial: guide.partial,
				};
			}),
		);
		collectors.push(
			await collector("textures", log, async () => {
				const jars = zip.names
					.filter((n) => n.toLowerCase().endsWith(".jar"))
					.sort(compareStrings);
				const sources: TextureSource[] = jars.map((name) => ({
					label: name,
					open: async () => Zip.fromBuffer(await zip.read(name)),
				}));
				const jar = options.minecraftJar;
				if (jar && minecraft !== null)
					sources.push({ label: minecraft.name, open: () => Zip.open(jar) });
				const textures = await readTextures(sources);
				const files = raw.RAW_STATIC_COLLECTORS.textures;
				await put(
					outDir,
					files.zip,
					writeZip(
						[...textures.pngs]
							.sort(([a], [b]) => compareStrings(a, b))
							.map(([sha, data]) => ({ name: `${sha}.png`, data })),
					),
				);
				await put(outDir, `${files.file}.gz`, jsonl(textures.records));
				const missingJar = minecraft === null;
				return {
					rows: textures.records.length,
					notes: [
						...(missingJar
							? [
									`no vanilla client jar${spec === null ? "" : ` (${spec.name})`}: vanilla textures only where a mod ships them`,
								]
							: []),
						...textures.notes,
					],
					partial: missingJar,
				};
			}),
		);

		const run: raw.StaticRun = {
			side: "static",
			format: raw.RAW_FORMAT,
			reader: { tree: options.tree },
			release: options.release,
			client: {
				sha256: options.clientSha256 ?? (await hashFile(clientZip, "sha256")),
			},
			minecraft,
			startedAt,
			finishedAt: new Date().toISOString(),
			status: "ok",
			collectors,
		};
		await put(
			outDir,
			"run.json",
			`${JSON.stringify(raw.StaticRun.parse(run), null, 2)}\n`,
		);
		await put(outDir, "done", "");
		return run;
	} finally {
		zip.close();
	}
}

export interface RunStaticOptions
	extends Omit<ReadStaticOptions, "minecraftJar"> {
	clientZip: string;
	outDir: string;
	/** Where the vanilla jar is cached: `$ALMANAC_CACHE` by default, under `mojang/libraries/` as the client launch keeps it. */
	cache?: string;
}

/**
 * The static stage as `almanac export` runs it: fetch the vanilla client jar the pack names into the shared Mojang
 * cache (verified by sha1), then `readStatic`.
 */
export async function runStatic(o: RunStaticOptions): Promise<raw.StaticRun> {
	const log = o.log ?? (() => {});
	const zip = await Zip.open(o.clientZip);
	let spec: MinecraftJar | null;
	try {
		spec = await minecraftJar(zip);
	} finally {
		zip.close();
	}
	let jar: string | null = null;
	if (spec !== null) {
		jar = join(o.cache ?? cacheDir(), "mojang", "libraries", spec.path);
		if ((await fetchVerified(spec.urls, jar, spec)) !== null)
			log(`  static: downloaded ${spec.name}`);
	} else log("  static: the pack names no vanilla client jar");
	const { clientZip, outDir, cache: _cache, ...rest } = o;
	return readStatic(clientZip, outDir, { ...rest, minecraftJar: jar });
}
