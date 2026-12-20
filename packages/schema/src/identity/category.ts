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
 * `nei:<handler id>`, else `nei:<handler class>/<overlay>`. Pages still equal after that get
 * `/<slug of the English name>` appended. The result is aligned with `pages`; equal keys that remain
 * are category collisions for gate G2.
 */
export function neiCategoryKeys(pages: readonly NeiPageIdentity[]): string[] {
	const base = pages.map((p) =>
		p.handlerId !== undefined && p.handlerId !== ""
			? `nei:${p.handlerId}`
			: `nei:${p.handlerClass}${p.overlay ? `/${p.overlay}` : ""}`,
	);
	const counts = new Map<string, number>();
	for (const key of base) counts.set(key, (counts.get(key) ?? 0) + 1);
	return base.map((key, i) =>
		(counts.get(key) ?? 0) > 1 ? `${key}/${slugId(pages[i]?.name ?? "")}` : key,
	);
}
