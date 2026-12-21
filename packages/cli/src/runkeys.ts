import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { promisify } from "node:util";
import type { Overrides, Release } from "@gtnh-almanac/catalog";
import { canonicalJson, type Json, sha256Hex } from "@gtnh-almanac/schema";

const run = promisify(execFile);

/** `git rev-parse HEAD:<path>`: a tree or blob hash at HEAD; works in a shallow checkout (DESIGN §10). */
export async function gitObject(path: string): Promise<string> {
	const { stdout } = await run("git", ["rev-parse", `HEAD:${path}`]);
	return stdout.trim();
}

export async function headCommit(): Promise<string> {
	const { stdout } = await run("git", ["rev-parse", "HEAD"]);
	return stdout.trim();
}

/** The overrides that apply to one release, as canonical JSON: its own entry and the disabled mods. */
export function overridesFor(overrides: Overrides, release: string): string {
	return canonicalJson({
		release: (overrides.releases[release] ?? null) as Json,
		disableMods: overrides.disableMods as Json,
	});
}

export interface RunKeys {
	packKey: string;
	gameKey: string;
	staticKey: string;
	buildKey: string;
}

/** The static stage arrives in M6; until `packages/static` exists its key is this constant. */
export const NO_STATIC_STAGE = "no-static-stage";

/** The code trees each key covers, read once per process. */
export interface Trees {
	exporter: string;
	exporterBuild: string;
	shape: string;
	staticTree: string | null;
	schema: string;
	build: string;
	lockfile: string;
}

export async function readTrees(): Promise<Trees> {
	const staticExists = await access("packages/static").then(
		() => true,
		() => false,
	);
	const exporterBuild = await Promise.all(
		[
			"exporter/build.gradle.kts",
			"exporter/dependencies.gradle",
			"exporter/gradle.properties",
		].map(gitObject),
	);
	return {
		exporter: await gitObject("exporter/src/main"),
		exporterBuild: exporterBuild.join("\n"),
		shape: await gitObject("packages/harness/src/shape"),
		staticTree: staticExists ? await gitObject("packages/static") : null,
		schema: await gitObject("packages/schema"),
		build: await gitObject("packages/build"),
		lockfile: await gitObject("pnpm-lock.yaml"),
	};
}

const key = (...parts: string[]) => sha256Hex(parts.join("\n"));

/**
 * The stage keys of DESIGN §10. A key changes only when something that shapes its stage changes, so a
 * normalizer change rebuilds every release from stored raw input without launching the game.
 */
export function runKeys(
	release: Release,
	overrides: Overrides,
	trees: Trees,
): RunKeys {
	const server = release.server.sha256;
	const client = release.client.sha256;
	if (server === null || client === null)
		throw new Error(
			`${release.id}: no pack sha256 in the catalog yet; run almanac mirror ${release.id}`,
		);
	const packKey = key("pack", server, client);
	const gameKey = key(
		"game",
		packKey,
		trees.exporter,
		trees.exporterBuild,
		trees.shape,
		overridesFor(overrides, release.id),
		String(release.jdk),
	);
	const staticKey =
		trees.staticTree === null
			? NO_STATIC_STAGE
			: key("static", client, trees.staticTree, release.translations ?? "none");
	const buildKey = key(
		"build",
		gameKey,
		staticKey,
		trees.schema,
		trees.build,
		trees.lockfile,
	);
	return { packKey, gameKey, staticKey, buildKey };
}
