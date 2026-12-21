import type { RecipeKeys } from "@gtnh-almanac/build";
import { compareStrings } from "@gtnh-almanac/schema";
import { Findings, percent, short } from "../findings.ts";
import type { Thresholds } from "../thresholds.ts";
import type { Baseline, Candidate } from "../types.ts";

const byCategory = (recipes: readonly RecipeKeys[]) => {
	const map = new Map<string, string[]>();
	for (const r of recipes) {
		const keys = map.get(r.category);
		if (keys === undefined) map.set(r.category, [r.key]);
		else keys.push(r.key);
	}
	return map;
};

/** Why G7 does not apply against S, or `null` when it does: it judges a re-export of the same pack and schema. */
export function stabilitySkip(
	candidate: Candidate,
	same: Baseline,
): string | null {
	if (candidate.runKeys.packKey !== same.runKeys.packKey)
		return `the pack differs from S ${short(same.runKeys.buildKey)} (packKey)`;
	if (candidate.userVersion !== same.userVersion)
		return `user_version ${candidate.userVersion} differs from S's ${same.userVersion}`;
	return null;
}

/**
 * G7 key stability against S (DESIGN §14), for a re-export of the same pack under the same schema. Per
 * category of S, at least `G7.categoryKeys` of S's recipe keys are still present, or all of them when
 * `gameKey` and `staticKey` also equal S's (the same raw input, built again). Added keys are reported and
 * never fail. A `G7.volatile` category is only reported on a re-export. Recipe keys only: table hashes are not compared (DESIGN Q17).
 *
 * Subject: the category key, for example `gt:gt.recipe.centrifuge`.
 */
export function keyStability(
	candidate: Candidate,
	same: Baseline,
	thresholds: Thresholds["G7"],
): { findings: Findings; summary: string } {
	const findings = new Findings();
	const sameInput =
		candidate.runKeys.gameKey === same.runKeys.gameKey &&
		candidate.runKeys.staticKey === same.runKeys.staticKey;
	const needed = sameInput ? 1 : thresholds.categoryKeys;

	const volatile = new Set(
		sameInput ? [] : thresholds.volatile.map((v) => v.category),
	);

	const before = byCategory(same.keys.recipes);
	const after = byCategory(candidate.keys.recipes);
	const present = new Set(candidate.keys.recipes.map((r) => r.key));
	const previous = new Set(same.keys.recipes.map((r) => r.key));
	let lostTotal = 0;
	let addedTotal = 0;
	const categories = [...new Set([...before.keys(), ...after.keys()])].sort(
		compareStrings,
	);
	for (const category of categories) {
		const keys = before.get(category) ?? [];
		const kept = keys.filter((k) => present.has(k)).length;
		const lost = keys.length - kept;
		const added = (after.get(category) ?? []).filter(
			(k) => !previous.has(k),
		).length;
		lostTotal += lost;
		addedTotal += added;
		if (volatile.has(category) && (lost > 0 || added > 0))
			findings.note(
				`${category}: ${lost} keys lost, ${added} added; volatile, not judged`,
			);
		else if (keys.length > 0 && kept < needed * keys.length)
			findings.fail(
				category,
				`${kept} of S's ${keys.length} keys present (${percent(kept / keys.length)}), ${lost} lost, ${added} added; at least ${percent(needed)} needed`,
			);
		else if (lost > 0 || added > 0)
			findings.note(`${category}: ${lost} keys lost, ${added} added`);
	}
	const rule = sameInput
		? "same game and static input as S: every key must stay"
		: `same pack as S: at least ${percent(needed)} of each category's keys must stay`;
	return {
		findings,
		summary: `S ${short(same.runKeys.buildKey)}: ${before.size} categories, ${same.keys.recipes.length} keys; ${lostTotal} lost, ${addedTotal} added; ${rule}`,
	};
}
