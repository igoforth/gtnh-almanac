import {
	itemKey,
	type raw,
	subjectRef,
	WILDCARD_META,
} from "@gtnh-almanac/schema";
import type { Findings } from "./findings.ts";
import type { CategoryRow, Model } from "./model.ts";

type NaturalRecord = raw.RawRecord<"kubatech-mobs">;
type ThaumcraftRecord = raw.RawRecord<"thaumcraft">;
type OverclockRecord = raw.RawRecord<"gregtech-overclocks">;
export type MobDrop = NonNullable<NaturalRecord["drops"]>[number];
export type Overclock = Extract<OverclockRecord, { type: "overclock" }>;

export interface Overclocks {
	/** Category ref -> profile. */
	profiles: Map<string, string>;
	/** The primary key without the tier -> record. */
	results: Map<string, Overclock>;
}

export const emptyOverclocks = (): Overclocks => ({
	profiles: new Map(),
	results: new Map(),
});

const registry = (
	native: string,
	family: string,
	modId: string,
	grid = false,
): CategoryRow => ({
	native,
	source: "registry",
	family,
	modId,
	handlerClass: null,
	grid,
	readMode: "registry",
	truncated: false,
});

/** The families whose entries have a game name (DESIGN §6.5), by collector. */
export const NATURAL_FAMILIES = {
	"forestry-bees": {
		category: "forestry:bees",
		family: "bees",
		modId: "Forestry",
	},
	"ic2-crops": { category: "ic2:crops", family: "crops", modId: "IC2" },
	"cropsnh-crops": {
		category: "cropsnh:crops",
		family: "crops",
		modId: "cropsnh",
	},
	"kubatech-mobs": {
		category: "kubatech:mobs",
		family: "mobs",
		modId: "kubatech",
	},
} as const;

export function addNatural(
	model: Model,
	collector: keyof typeof NATURAL_FAMILIES,
	records: readonly NaturalRecord[],
): void {
	if (records.length === 0) return;
	const { category, family, modId } = NATURAL_FAMILIES[collector];
	model.category(category, registry(category, family, modId));
	for (const r of records) {
		model.addRecipe(
			{
				category,
				natural: r.key,
				eut: r.eut,
				ticks: r.ticks,
				extra: r.extra,
				drops: r.drops,
			},
			[
				...model.orderedSlots("in", r.in),
				// `drops` describes the outputs by position. Everywhere else the game keeps them in a hash map.
				...(r.drops === undefined
					? model.sortedSlots("out", r.out)
					: model.orderedSlots("out", r.out)),
				...model.sortedSlots("other", r.other),
			],
		);
	}
}

/**
 * Thaumcraft's recipes: aspects, research and instability are part of a recipe's identity, in `extra`. Mods also
 * register aspects for items a player never meets, so essentia is kept only for items another source has; call
 * this after every other source of items.
 */
export function addThaumcraft(
	model: Model,
	records: readonly ThaumcraftRecord[],
	findings: Findings,
): void {
	const essentia = (r: ThaumcraftRecord) => r.type === "essentia-smelting";
	const known = records.filter((r) => !essentia(r));
	let unmet = 0;
	const add = (r: ThaumcraftRecord) => {
		const category = `thaumcraft:${r.type}`;
		model.category(
			category,
			registry(category, "thaumcraft", "Thaumcraft", r.type === "arcane"),
		);
		model.addRecipe(
			{
				category,
				width: r.width,
				height: r.height,
				extra: {
					...r.extra,
					...(r.research === undefined ? {} : { research: r.research }),
					...Object.fromEntries(r.aspects.map(([a, n]) => [`aspect.${a}`, n])),
				},
			},
			[...model.orderedSlots("in", r.in), ...model.orderedSlots("out", r.out)],
		);
	};
	known.forEach(add);
	for (const r of records.filter(essentia)) {
		const i = r.in[0]?.i;
		if (
			i !== undefined &&
			"r" in i &&
			i.m !== WILDCARD_META &&
			!model.items.has(itemKey(i.r, i.m))
		)
			unmet++;
		else add(r);
	}
	if (unmet > 0)
		findings.note(
			`thaumcraft: essentia of ${unmet} items left out, which no other source has`,
		);
}

/** GregTech's overclock results; `mapKey` gives a recipe map's category key. */
export function addOverclocks(
	model: Model,
	records: readonly OverclockRecord[],
	mapKey: (map: string) => string,
	findings: Findings,
): void {
	for (const r of records) {
		if (r.type === "overclock") {
			model.overclocks.results.set(
				[r.profile, r.eut, r.ticks, r.heat, r.coil ?? ""].join("\u0000"),
				r,
			);
			continue;
		}
		const key = mapKey(r.map);
		if (!model.categories.has(key)) {
			findings.reject(
				"server/gregtech-overclocks",
				`gregtech-overclocks: map ${r.map} has no category`,
			);
			continue;
		}
		const ref = subjectRef("category", key);
		const existing = model.overclocks.profiles.get(ref);
		if (existing === undefined || r.profile < existing)
			model.overclocks.profiles.set(ref, r.profile);
	}
}
