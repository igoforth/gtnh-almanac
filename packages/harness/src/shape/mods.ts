import { mkdir, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import type { DisabledMod } from "@gtnh-almanac/catalog";

export const DISABLED_DIR = ".disabled-by-almanac";

const jarMatches = (jar: string, mod: string) => {
	const name = jar.toLowerCase();
	const prefix = mod.toLowerCase();
	return name.startsWith(prefix) && /^[-_ .]/.test(name.slice(prefix.length));
};

/**
 * Moves the jars of `catalog/overrides.json` `disableMods` into `mods/.disabled-by-almanac/` (DESIGN §11.4).
 * A jar matches when its file name starts with the mod's manifest name, case-insensitively, followed by a separator.
 */
export async function disableMods(
	modsDir: string,
	mods: readonly DisabledMod[],
): Promise<string[]> {
	const moved: string[] = [];
	const jars = (await readdir(modsDir)).filter((f) => f.endsWith(".jar"));
	for (const jar of jars) {
		if (!mods.some((m) => jarMatches(jar, m.mod))) continue;
		await mkdir(join(modsDir, DISABLED_DIR), { recursive: true });
		await rename(join(modsDir, jar), join(modsDir, DISABLED_DIR, jar));
		moved.push(jar);
	}
	return moved.sort();
}
