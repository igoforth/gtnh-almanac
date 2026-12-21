import { compareStrings } from "@gtnh-almanac/schema";
import type { GuideRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import type { Source } from "./source.ts";

export interface GuideStats {
	file: WrittenFile;
	chars: number;
	/** Pages per book and language. */
	books: Record<string, Record<string, number>>;
	parentsUnknown: number;
}

const list = (json: string): unknown[] => {
	const value: unknown = JSON.parse(json);
	return Array.isArray(value) ? value : [];
};

/**
 * `guide.jsonl` from `guide_pages`, as alu's `make-packdata.py guide` writes it: every page of every language,
 * sorted by book, language, path, the body as written without the newlines around it. The language is spelled
 * as the guide pack's folder is (`zh_cn`, `en_us`), and a parent that names no page is marked `parentUnknown`.
 */
export function writeGuide(src: Source, outDir: string): GuideStats | null {
	if (!src.hasTable("guide_pages")) return null;
	const pages = src.data
		.prepare(
			"SELECT book, path, lang, title, parent, position, icon, items, quests, categories, author, date, markdown FROM guide_pages",
		)
		.all() as {
		book: string;
		path: string;
		lang: string;
		title: string | null;
		parent: string | null;
		position: number | null;
		icon: string | null;
		items: string;
		quests: string;
		categories: string;
		author: string | null;
		date: string | null;
		markdown: string;
	}[];
	if (pages.length === 0) return null;
	const folder = (lang: string) => lang.toLowerCase();
	const present = new Set(
		pages.map((p) => `${p.book}\0${folder(p.lang)}\0${p.path}`),
	);
	pages.sort(
		(a, b) =>
			compareStrings(a.book, b.book) ||
			compareStrings(folder(a.lang), folder(b.lang)) ||
			compareStrings(a.path, b.path),
	);
	const out = new JsonLines(outDir, "guide.jsonl");
	const books: Record<string, Record<string, number>> = {};
	let chars = 0;
	let parentsUnknown = 0;
	for (const p of pages) {
		const lang = folder(p.lang);
		const unknown =
			p.parent !== null && !present.has(`${p.book}\0${lang}\0${p.parent}`);
		if (unknown) parentsUnknown++;
		const items = list(p.items) as NonNullable<GuideRow["items"]>;
		const quests = list(p.quests) as string[];
		const categories = list(p.categories) as string[];
		const text = p.markdown.replace(/^\n+|\n+$/g, "");
		const row: GuideRow = {
			book: p.book,
			lang,
			path: p.path,
			...(p.title === null || p.title === "" ? {} : { title: p.title }),
			...(p.parent === null ? {} : { parent: p.parent }),
			...(unknown ? { parentUnknown: true as const } : {}),
			...(p.position === null ? {} : { position: p.position }),
			...(p.icon === null
				? {}
				: { icon: JSON.parse(p.icon) as NonNullable<GuideRow["icon"]> }),
			...(items.length > 0 ? { items } : {}),
			...(quests.length > 0 ? { quests } : {}),
			...(categories.length > 0 ? { categories } : {}),
			...(p.author === null ? {} : { author: p.author }),
			...(p.date === null ? {} : { date: p.date }),
			text,
		};
		out.add(row);
		chars += text.length;
		const book = books[p.book] ?? {};
		book[lang] = (book[lang] ?? 0) + 1;
		books[p.book] = book;
	}
	return { file: out.close(), chars, books, parentsUnknown };
}
