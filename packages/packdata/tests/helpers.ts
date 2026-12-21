import {
	cp,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { buildRelease } from "@gtnh-almanac/build";

/** The build package's hand-written raw fixture: both sides, every collector. */
export const FIXTURE_RAW = join(
	import.meta.dirname,
	"..",
	"..",
	"build",
	"tests",
	"fixtures",
	"raw",
);

export const tempDir = (prefix: string) =>
	mkdtemp(join(tmpdir(), `almanac-packdata-${prefix}-`));

export interface Built {
	data: string;
	images: string;
}

/** The fixture's two game sides and its static stage (DESIGN §3). */
const STAGES = ["server", "client", "static"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * Builds a release from the fixture, after `edit` rewrites the lines of each `<stage>/<file>.jsonl` (return
 * `null` to delete the file); `stages` keeps only those of the game sides and the static stage.
 */
export async function buildFixture(
	edit: (file: string, lines: string[]) => string[] | null = (_, l) => l,
	stages: readonly Stage[] = STAGES,
): Promise<Built> {
	const raw = await tempDir("raw");
	await cp(FIXTURE_RAW, raw, { recursive: true });
	for (const side of STAGES) {
		if (!stages.includes(side)) {
			await rm(join(raw, side), { recursive: true });
			continue;
		}
		for (const name of await readdir(join(raw, side))) {
			if (!name.endsWith(".jsonl")) continue;
			const path = join(raw, side, name);
			const lines = (await readFile(path, "utf8"))
				.split("\n")
				.filter((l) => l !== "");
			const edited = edit(`${side}/${name}`, lines);
			if (edited === null) await rm(path);
			else await writeFile(path, `${edited.join("\n")}\n`);
		}
	}
	const out = await tempDir("build");
	await buildRelease({
		rawDir: raw,
		outDir: out,
		dataset: { build_key: "build-1", channel: "stable" },
	});
	return { data: join(out, "data.sqlite"), images: join(out, "images.sqlite") };
}

/** Every file under `dir` with its bytes, by relative path. */
export async function filesOf(dir: string): Promise<Map<string, Buffer>> {
	const out = new Map<string, Buffer>();
	for (const entry of await readdir(dir, {
		recursive: true,
		withFileTypes: true,
	})) {
		if (!entry.isFile()) continue;
		const path = join(entry.parentPath, entry.name);
		out.set(relative(dir, path), await readFile(path));
	}
	return out;
}

/** The lines of a `.jsonl` file as values. */
export async function jsonLines<T = Record<string, unknown>>(
	path: string,
): Promise<T[]> {
	return (await readFile(path, "utf8"))
		.split("\n")
		.filter((l) => l !== "")
		.map((l) => JSON.parse(l) as T);
}

export async function json<T = unknown>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, "utf8")) as T;
}
