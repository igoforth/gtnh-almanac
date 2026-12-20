import { cp, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FIXTURE_RAW = join(import.meta.dirname, "fixtures", "raw");

export const tempDir = (prefix: string) =>
	mkdtemp(join(tmpdir(), `almanac-${prefix}-`));

/** A seeded permutation (mulberry32), so a failing shuffle reproduces. */
export function shuffle<T>(items: readonly T[], seed: number): T[] {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(next() * (i + 1));
		[out[i], out[j]] = [out[j] as T, out[i] as T];
	}
	return out;
}

/** Copies the fixture raw dir; `edit` rewrites the lines of `<side>/<file>.jsonl` files. */
export async function copyFixture(
	edit?: (file: string, lines: string[]) => string[],
): Promise<string> {
	const dir = await tempDir("raw");
	await cp(FIXTURE_RAW, dir, { recursive: true });
	if (edit === undefined) return dir;
	for (const side of ["server", "client"]) {
		for (const name of await readdir(join(dir, side))) {
			if (!name.endsWith(".jsonl")) continue;
			const path = join(dir, side, name);
			const lines = (await readFile(path, "utf8"))
				.split("\n")
				.filter((l) => l !== "");
			await writeFile(path, `${edit(`${side}/${name}`, lines).join("\n")}\n`);
		}
	}
	return dir;
}
