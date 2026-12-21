import { slugId } from "../release.ts";

/** `gt:<canonical map id>`; the canonical id is the newest spelling after the aliases (DESIGN §6.3). */
export function gtCategoryKey(canonicalMapId: string): string {
	return `gt:${canonicalMapId}`;
}

export interface NeiPageIdentity {
	/** NEI's own handler id, when the NEI build exposes one. */
	handlerId?: string | undefined;
	handlerClass: string;
	overlay?: string | undefined;
	/** The English page name; it separates pages that are otherwise equal. */
	name: string;
}

/**
 * NEI page keys (DESIGN §6.3): `nei:<recipe id>/<handler class>`, where the recipe id is NEI's own
 * (`RecipeCatalysts.getRecipeID`: the overlay id, else the handler id). NEI shares one recipe id among every
 * page of a kind (2.9.3: twenty `crafting` pages), so the class is always part of the key; that keeps a page's
 * key stable when another mod adds a page with the same id. When the recipe id is the class itself, the key is
 * `nei:<class>`; without a recipe id (older NEI) it is `nei:<class>/<overlay>`. Pages still equal after that get
 * `/<slug of the English name>`; equal keys that remain are category collisions for gate G2.
 */
export function neiCategoryKeys(pages: readonly NeiPageIdentity[]): string[] {
	const base = pages.map((p) => {
		if (p.handlerId === undefined || p.handlerId === "")
			return `nei:${p.handlerClass}${p.overlay ? `/${p.overlay}` : ""}`;
		return p.handlerId === p.handlerClass
			? `nei:${p.handlerClass}`
			: `nei:${p.handlerId}/${p.handlerClass}`;
	});
	const counts = new Map<string, number>();
	for (const key of base) counts.set(key, (counts.get(key) ?? 0) + 1);
	return base.map((key, i) =>
		(counts.get(key) ?? 0) > 1 ? `${key}/${slugId(pages[i]?.name ?? "")}` : key,
	);
}
