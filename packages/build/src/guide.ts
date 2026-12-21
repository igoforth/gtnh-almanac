import { canonicalJson, type Json, type raw } from "@gtnh-almanac/schema";
import type { Findings } from "./findings.ts";
import type { GuidePageRow, Model } from "./model.ts";

/** `zh_cn` → `zh_CN`: a guide folder's language in the dataset's spelling (`names.lang`). */
export const guideLang = (folder: string) =>
	`${folder.slice(0, 2)}_${folder.slice(3).toUpperCase()}`;

/** Python's `posixpath.normpath`. */
function normpath(path: string): string {
	if (path === "") return ".";
	const slashes =
		path.startsWith("//") && !path.startsWith("///")
			? 2
			: path.startsWith("/")
				? 1
				: 0;
	const parts: string[] = [];
	for (const part of path.split("/")) {
		if (part === "" || part === ".") continue;
		if (
			part !== ".." ||
			(slashes === 0 && parts.length === 0) ||
			parts[parts.length - 1] === ".."
		)
			parts.push(part);
		else if (parts.length > 0) parts.pop();
	}
	return "/".repeat(slashes) + parts.join("/") || ".";
}

const dirname = (path: string) => {
	const slash = path.lastIndexOf("/");
	return slash < 0 ? "" : path.slice(0, slash);
};
const join = (dir: string, name: string) =>
	name.startsWith("/") || dir === "" ? name : `${dir}/${name}`;

/**
 * The page a `navigation.parent` names, as alu resolves it: written from the top of the book, or from the page's
 * own folder when it starts with a dot, an optional `book:` prefix dropped. `null` when it names no page.
 */
function resolveParent(
	written: string,
	path: string,
	exists: (p: string) => boolean,
): string | null {
	const colon = written.indexOf(":");
	const name = colon < 0 ? written : written.slice(colon + 1);
	const here = dirname(path);
	const bare = name.replace(/^\/+/, "");
	const tries = name.startsWith(".")
		? [join(here, name)]
		: [bare, join(here, bare)];
	for (const candidate of tries) {
		const normal = normpath(candidate);
		if (exists(normal)) return normal;
	}
	return null;
}

const json = (value: unknown) => canonicalJson(value as Json);

/** Fills `guide_pages` from the static stage's records: one row per book, path and language. */
export function addGuide(
	model: Model,
	records: readonly raw.GuideRecord[],
	findings: Findings,
): void {
	// Of several records for one page, the one with the smallest canonical JSON, so record order cannot matter.
	const pages = new Map<string, { record: raw.GuideRecord; content: string }>();
	for (const record of records) {
		const key = `${record.book}\u0000${record.lang}\u0000${record.path}`;
		const content = json(record);
		const existing = pages.get(key);
		if (existing === undefined || content < existing.content)
			pages.set(key, { record, content });
	}
	let unknownParents = 0;
	for (const { record: p } of pages.values()) {
		const lang = guideLang(p.lang);
		let parent: string | null = null;
		if (p.parent !== undefined) {
			parent = resolveParent(p.parent, p.path, (candidate) =>
				pages.has(`${p.book}\u0000${p.lang}\u0000${candidate}`),
			);
			if (parent === null) {
				parent = p.parent;
				unknownParents++;
			}
		}
		const row: GuidePageRow = {
			book: p.book,
			path: p.path,
			lang,
			title: p.title ?? null,
			parent,
			position: p.position ?? null,
			icon: p.icon === undefined ? null : json(p.icon),
			items: json(p.items),
			quests: json(p.quests),
			categories: json(p.categories),
			author: p.author ?? null,
			date: p.date ?? null,
			markdown: p.text,
			source: "pack",
		};
		model.guidePages.set(`${p.book}\u0000${p.path}\u0000${lang}`, row);
	}
	if (unknownParents > 0)
		findings.note(
			`guide: ${unknownParents} pages name a parent that is no page; kept as written`,
		);
}
