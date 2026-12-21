import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRelease } from "../src/build.ts";
import { copyFixture, FIXTURE_RAW, shuffle, tempDir } from "./helpers.ts";

// Gate G6 on fixtures: the same raw input gives the same content hash, and so does shuffled input.
describe("determinism (G6)", () => {
	it("gives the same bytes when the same raw input is built twice", async () => {
		const [a, b] = [await tempDir("a"), await tempDir("b")];
		const [ra, rb] = [
			await buildRelease({ rawDir: FIXTURE_RAW, outDir: a }),
			await buildRelease({ rawDir: FIXTURE_RAW, outDir: b }),
		];
		expect(ra.contentHash).toBe(rb.contentHash);
		expect(
			(await readFile(join(a, "data.sqlite"))).equals(
				await readFile(join(b, "data.sqlite")),
			),
		).toBe(true);
		expect(
			(await readFile(join(a, "keys.jsonl.zst"))).equals(
				await readFile(join(b, "keys.jsonl.zst")),
			),
		).toBe(true);
		expect(ra.images.contentHash).toBe(rb.images.contentHash);
		expect(
			(await readFile(join(a, "images.sqlite"))).equals(
				await readFile(join(b, "images.sqlite")),
			),
		).toBe(true);
	});

	it.each([1, 2, 3])(
		"gives the same content hash when every raw file is shuffled (seed %i)",
		async (seed) => {
			const reference = await buildRelease({
				rawDir: FIXTURE_RAW,
				outDir: await tempDir("ref"),
			});
			const shuffled = await copyFixture((_file, lines) =>
				shuffle(lines, seed),
			);
			const out = await tempDir("shuffled");
			const report = await buildRelease({ rawDir: shuffled, outDir: out });
			expect(report.contentHash).toBe(reference.contentHash);
			expect(report.images.contentHash).toBe(reference.images.contentHash);
			expect(report.crossCheck).toEqual(reference.crossCheck);
			expect((await readFile(join(out, "data.sqlite"))).length).toBeGreaterThan(
				0,
			);
			await rm(shuffled, { recursive: true });
		},
	);
});
