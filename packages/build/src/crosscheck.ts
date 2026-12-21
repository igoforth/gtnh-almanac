import { compareStrings } from "@gtnh-almanac/schema";

/** One GT map in gate G5's comparison: distinct comparison keys (DESIGN §6.4) on each side. */
export interface MapCrossCheck {
	/** Server recipes NEI can show: GT's `mHidden` recipes are left out. */
	server: number;
	/** Keys found only among the server's hidden recipes. */
	hidden: number;
	/** Recipes NEI's GT pages for this map draw. */
	nei: number;
	/** Keys on both sides. */
	matched: number;
	/** NEI pages that wrap this map. */
	pages: number;
}

/** Gate G5's input: the server's registry recipes against what NEI draws for the same family. */
export interface CrossCheck {
	/** GT map category key → comparison. */
	maps: Record<string, MapCrossCheck>;
	/** Registry family category key (crafting, smelting) → records the server registered and NEI drew. */
	families: Record<string, { server: number; nei: number }>;
}

const sortedRecord = <T>(map: ReadonlyMap<string, T>): Record<string, T> =>
	Object.fromEntries(
		[...map].sort(([a], [b]) => compareStrings(a, b)),
	) as Record<string, T>;

/** Collects both sides while the builder reads them; NEI's rows never enter the dataset (DESIGN §4). */
export class CrossCheckCollector {
	private readonly server = new Map<string, Set<string>>();
	private readonly hiddenKeys = new Map<string, Set<string>>();
	private readonly nei = new Map<string, Set<string>>();
	private readonly pages = new Map<string, number>();
	private readonly families = new Map<
		string,
		{ server: number; nei: number }
	>();

	private static add(
		map: Map<string, Set<string>>,
		category: string,
		key: string,
	) {
		const set = map.get(category) ?? new Set<string>();
		set.add(key);
		map.set(category, set);
	}

	serverRecipe(category: string, key: string, hidden: boolean): void {
		CrossCheckCollector.add(
			hidden ? this.hiddenKeys : this.server,
			category,
			key,
		);
	}

	neiPage(category: string): void {
		this.pages.set(category, (this.pages.get(category) ?? 0) + 1);
	}

	neiRecipe(category: string, key: string): void {
		CrossCheckCollector.add(this.nei, category, key);
	}

	family(category: string, side: "server" | "nei", count = 1): void {
		const row = this.families.get(category) ?? { server: 0, nei: 0 };
		row[side] += count;
		this.families.set(category, row);
	}

	result(): CrossCheck {
		const categories = new Set([
			...this.server.keys(),
			...this.hiddenKeys.keys(),
			...this.nei.keys(),
			...this.pages.keys(),
		]);
		const maps = new Map<string, MapCrossCheck>();
		for (const category of categories) {
			const server = this.server.get(category) ?? new Set<string>();
			const nei = this.nei.get(category) ?? new Set<string>();
			const hidden = [...(this.hiddenKeys.get(category) ?? [])].filter(
				(k) => !server.has(k),
			).length;
			maps.set(category, {
				server: server.size,
				hidden,
				nei: nei.size,
				matched: [...nei].filter((k) => server.has(k)).length,
				pages: this.pages.get(category) ?? 0,
			});
		}
		return { maps: sortedRecord(maps), families: sortedRecord(this.families) };
	}
}
