import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Downloaded pack zips, JDKs and Mojang files: `$ALMANAC_CACHE`, default `~/.cache/gtnh-almanac` (DESIGN §11.1). */
export const cacheDir = () =>
	resolve(
		process.env.ALMANAC_CACHE || join(homedir(), ".cache", "gtnh-almanac"),
	);

/** Unpacked packs: `$ALMANAC_WORK`, default `.almanac/work`. */
export const workDir = () =>
	resolve(process.env.ALMANAC_WORK || join(".almanac", "work"));
