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

/** Category prefixes of the registry families that builds published before milestone M8 were exported without. */
const LATER_FAMILIES = [
	"thaumcraft:",
	"forestry:bees",
	"ic2:crops",
	"cropsnh:crops",
	"kubatech:mobs",
];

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
	// A family the exporter reads now and did not read for the baseline is no change of the pack. A family that
	// is gone still counts.
	const unread = LATER_FAMILIES.filter(
		(family) => !sortedCategories(base).some((c) => c.startsWith(family)),
	);
	const added = sortedCategories(candidate)
		.filter((c) => unread.some((family) => c.startsWith(family)))
		.reduce((n, c) => n + (recipeCount(candidate, c) ?? 0), 0);
	const recipes = candidate.counts.recipes - added;
	const baseRecipes = base.counts.recipes;
	if (added > 0)
		findings.note(
			`recipes: ${added} recipes of families ${label} was exported without are not compared`,
		);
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

/** A share of a build's subjects, as a count over a total. */
interface Share {
	covered: number;
	of: number;
}

/**
 * The coverage sub-checks of G3: each returns `null` for a build published before its count existed. Name
 * and tooltip coverage are over items; icon coverage is over items, stacks and fluids, the kinds an icon has.
 */
const COVERAGE: readonly {
	subject: string;
	drop: (t: Thresholds["G3"]) => number;
	share: (r: BuildReport) => Share | null;
}[] = [
	{
		subject: "name-coverage",
		drop: (t) => t.nameCoverageDrop,
		share: (r) => counted(r.counts.namedItems, r.counts.items),
	},
	{
		subject: "icon-coverage",
		drop: (t) => t.iconCoverageDrop,
		share: (r) =>
			counted(
				r.counts.icons,
				r.counts.items +
					(r.counts.subjects.stack ?? 0) +
					(r.counts.subjects.fluid ?? 0),
			),
	},
	{
		subject: "tooltip-coverage",
		drop: (t) => t.tooltipCoverageDrop,
		share: (r) => counted(r.counts.tooltips, r.counts.items),
	},
];

function counted(covered: unknown, of: number): Share | null {
	return typeof covered === "number" ? { covered, of } : null;
}

const fraction = ({ covered, of }: Share) => (of === 0 ? 0 : covered / of);
const shareText = (s: Share) =>
	`${percent(fraction(s))} (${s.covered} of ${s.of})`;
const points = (ratio: number) => `${(ratio * 100).toFixed(2)} pp`;

const totals = (report: BuildReport) =>
	`${sortedCategories(report).length} categories, ${report.counts.recipes} recipes, ${report.counts.items} items`;

/**
 * G3 same-release regression against S (DESIGN §14). Per category of S, recipes ≥ `G3.categoryRecipes` of S's
 * and none missing; items ≥ `G3.items` of S's; English name, icon and tooltip coverage no further below S's
 * than their `G3.*CoverageDrop`. A coverage check is skipped while S predates its count. The rolling `daily`
 * release is judged with the G4 checks in place of these, because dailies move week to week (DESIGN §15.2).
 *
 * Subjects: the category key (for example `gt:gt.recipe.assembler`), `items`, `name-coverage`,
 * `icon-coverage` and `tooltip-coverage`; for `daily`, the G4 subjects `recipes`, `missing-categories` and
 * `items`.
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
	for (const check of COVERAGE) {
		const before = check.share(s);
		const now = check.share(c);
		if (before === null || now === null) {
			findings.note(
				`${check.subject}: not checked; ${before === null ? "S" : "the candidate"} has no count for it`,
			);
			continue;
		}
		const drop = check.drop(t);
		const line = `${shareText(now)}, S ${shareText(before)}`;
		if (fraction(now) < fraction(before) - drop)
			findings.fail(
				check.subject,
				`${line}; at most ${points(drop)} below S allowed`,
			);
		else findings.note(`${check.subject}: ${line}`);
	}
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
