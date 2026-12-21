import type { BuildReport } from "@gtnh-almanac/build";
import { change, Findings, listed, percent, short } from "../findings.ts";
import type { Thresholds } from "../thresholds.ts";
import type { Baseline, Candidate } from "../types.ts";

/** The rolling release id of the newest daily build (DESIGN §13.5). */
export const DAILY_RELEASE = "daily";

const recipeCount = (
	report: BuildReport,
	category: string,
): number | undefined =>
	Object.hasOwn(report.counts.categories, category)
		? report.counts.categories[category]
		: undefined;

const sortedCategories = (report: BuildReport) =>
	Object.keys(report.counts.categories).sort();

const within = (value: number, base: number, tolerance: number) =>
	base === 0 ? value === 0 : Math.abs(value - base) <= tolerance * base;

/**
 * The neighbour checks of G4, against any baseline. Subjects: `recipes` (total count), `missing-categories`
 * (how many of the baseline's categories are gone), `items`.
 */
function neighbourChecks(
	findings: Findings,
	candidate: BuildReport,
	base: BuildReport,
	label: string,
	thresholds: Thresholds["G4"],
): void {
	const recipes = candidate.counts.recipes;
	const baseRecipes = base.counts.recipes;
	if (!within(recipes, baseRecipes, thresholds.recipesChange))
		findings.fail(
			"recipes",
			`${recipes} recipes, ${change(recipes, baseRecipes)} against ${label}'s ${baseRecipes}; at most ${percent(thresholds.recipesChange)} either way`,
		);

	const missing = sortedCategories(base).filter(
		(c) => recipeCount(candidate, c) === undefined,
	);
	const line = `${missing.length} of ${label}'s ${sortedCategories(base).length} categories missing, at most ${thresholds.missingCategories} allowed`;
	if (missing.length > thresholds.missingCategories)
		findings.fail("missing-categories", `${line}: ${listed(missing, 100)}`);
	else if (missing.length > 0)
		findings.note(`missing-categories: ${line}: ${listed(missing)}`);

	const items = candidate.counts.items;
	const baseItems = base.counts.items;
	if (!within(items, baseItems, thresholds.itemsChange))
		findings.fail(
			"items",
			`${items} items, ${change(items, baseItems)} against ${label}'s ${baseItems}; at most ${percent(thresholds.itemsChange)} either way`,
		);
}

const totals = (report: BuildReport) =>
	`${sortedCategories(report).length} categories, ${report.counts.recipes} recipes, ${report.counts.items} items`;

/**
 * G3 same-release regression against S (DESIGN §14). Per category of S, recipes ≥ `G3.categoryRecipes` of S's
 * and none missing; items ≥ `G3.items` of S's. The rolling `daily` release is judged with the G4 checks in
 * place of these, because dailies move week to week (DESIGN §15.2).
 *
 * Subjects: the category key (for example `gt:gt.recipe.assembler`) and `items`; for `daily`, the G4
 * subjects `recipes`, `missing-categories` and `items`.
 */
export function sameRelease(
	candidate: Candidate,
	same: Baseline,
	thresholds: Thresholds,
): { findings: Findings; summary: string } {
	const findings = new Findings();
	const c = candidate.report;
	const s = same.report;
	const summary = `${totals(c)}; S ${short(same.runKeys.buildKey)}: ${totals(s)}`;

	if (candidate.release === DAILY_RELEASE) {
		neighbourChecks(findings, c, s, "S", thresholds.G4);
		findings.note("daily: judged with the G4 thresholds against S");
		return { findings, summary };
	}

	const t = thresholds.G3;
	for (const category of sortedCategories(s)) {
		const base = recipeCount(s, category) ?? 0;
		const now = recipeCount(c, category);
		if (now === undefined)
			findings.fail(category, `missing; S has ${base} recipes`);
		else if (now < t.categoryRecipes * base)
			findings.fail(
				category,
				`${now} recipes, ${percent(now / base)} of S's ${base}; at least ${percent(t.categoryRecipes)} needed`,
			);
	}
	if (c.counts.items < t.items * s.counts.items)
		findings.fail(
			"items",
			`${c.counts.items} items, ${percent(c.counts.items / s.counts.items)} of S's ${s.counts.items}; at least ${percent(t.items)} needed`,
		);

	const added = sortedCategories(c).filter(
		(k) => recipeCount(s, k) === undefined,
	);
	if (added.length > 0)
		findings.note(`${added.length} categories not in S: ${listed(added)}`);
	findings.note(
		"name coverage: not checked; the build report has no count of items with an en_US name",
	);
	findings.note(
		"icon and tooltip coverage: not checked; the build has no icons or tooltips",
	);
	return { findings, summary };
}

/**
 * G4 neighbour sanity against P (DESIGN §14): total recipes within ±`G4.recipesChange` of P's, at most
 * `G4.missingCategories` of P's categories missing, items within ±`G4.itemsChange`.
 *
 * Subjects: `recipes`, `missing-categories`, `items`.
 */
export function previousRelease(
	candidate: Candidate,
	previous: Baseline,
	thresholds: Thresholds["G4"],
): { findings: Findings; summary: string } {
	const findings = new Findings();
	neighbourChecks(findings, candidate.report, previous.report, "P", thresholds);
	return {
		findings,
		summary: `${totals(candidate.report)}; P ${previous.release} ${short(previous.runKeys.buildKey)}: ${totals(previous.report)}`,
	};
}
