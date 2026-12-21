import type { Overrides, Release } from "@gtnh-almanac/catalog";
import {
	type Acknowledgement,
	acknowledgementsHash,
} from "@gtnh-almanac/gates";
import {
	layout,
	prefixExists,
	readPointer,
	type Store,
} from "@gtnh-almanac/store";
import {
	NO_STATIC_STAGE,
	type RunKeys,
	runKeys,
	type Trees,
} from "./runkeys.ts";

export const OUTCOMES = [
	"none",
	"gate",
	"build",
	"static+build",
	"game+build",
	"full",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface PlanEntry {
	release: string;
	outcome: Outcome;
	jdk: number;
	keys: RunKeys;
	reason: string;
}

/** What `rejected/<release>/<buildKey>/report.json` records besides the build report. */
export interface RejectedRecord {
	acknowledgementsHash: string;
}

/**
 * One release's plan outcome (DESIGN §10): compare its run keys with the pointer, `rejected/` and the raw
 * input already stored. `none` and `gate` launch nothing; `build` rebuilds from stored raw input.
 */
export async function planRelease(
	release: Release,
	overrides: Overrides,
	trees: Trees,
	store: Store,
	acknowledged: readonly Acknowledgement[],
): Promise<PlanEntry> {
	const keys = runKeys(release, overrides, trees);
	const entry = (outcome: Outcome, reason: string): PlanEntry => ({
		release: release.id,
		outcome,
		jdk: release.jdk,
		keys,
		reason,
	});

	const pointer = await readPointer(store, release.id);
	if (pointer?.buildKey === keys.buildKey)
		return entry("none", "the pointer already has this build");

	const rejected = await store.get(
		layout.rejected(release.id, keys.buildKey, "report.json"),
	);
	if (rejected !== null) {
		const recorded = (
			JSON.parse(rejected.toString("utf8")) as Partial<RejectedRecord>
		).acknowledgementsHash;
		return recorded === acknowledgementsHash(acknowledged, release.id)
			? entry(
					"none",
					"this build was rejected and its acknowledgements have not changed",
				)
			: entry(
					"gate",
					"this build was rejected and its acknowledgements changed: re-run the gates",
				);
	}

	// Raw input counts only once its `done` marker is stored, which uploadDir sends last (DESIGN §7).
	const game =
		(await store.head(
			`${layout.raw(release.id, "game", keys.gameKey)}server/done`,
		)) !== null;
	const statics =
		keys.staticKey === NO_STATIC_STAGE ||
		(await prefixExists(
			store,
			layout.raw(release.id, "static", keys.staticKey),
		));
	if (game && statics)
		return entry("build", "raw input exists for both stages");
	if (game)
		return entry(
			"static+build",
			"game raw input exists, static raw input does not",
		);
	if (statics)
		return entry(
			"game+build",
			"static raw input exists, game raw input does not",
		);
	return entry("full", "no raw input for this release's keys");
}
