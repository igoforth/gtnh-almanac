import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	RELEASES_FILE,
	readCatalog,
	readOverrides,
	serializeCatalog,
} from "../src/io.ts";

const catalogDir = join(import.meta.dirname, "..", "..", "..", "catalog");

describe("committed catalog", () => {
	it("overrides.json passes its schema", async () => {
		await expect(readOverrides(catalogDir)).resolves.toMatchObject({
			enabledFrom: expect.any(String),
		});
	});

	it.runIf(existsSync(join(catalogDir, RELEASES_FILE)))(
		"releases.json passes its schema and is canonical",
		async () => {
			const text = await readFile(join(catalogDir, RELEASES_FILE), "utf8");
			expect(serializeCatalog(await readCatalog(catalogDir))).toBe(text);
		},
	);
});
