import { compareStrings, type raw } from "@gtnh-almanac/schema";
import { Zip } from "./zip.ts";

// The in-game guide (GuideNH), ported from alu's `make-packdata.py guide`. A guide pack is a resource pack zip under
// `config/guidenh/`: assets/<book>/guidenh/_<language>/<page>.md, each page Markdown with a little YAML in front.
// Pages are taken as written; parents are resolved by the builder, which sees every page.

const GUIDE_DIR = "config/guidenh/";
const PAGE =
	/^(?:.*\/)?assets\/([^/]+)\/guidenh\/_([a-z]{2}_[a-z]{2})\/(.+\.md)$/su;
const HEAD = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/u;
const H1 = /^#\s+(.+?)\s*$/mu;

export interface Guide {
	pages: raw.GuideRecord[];
	notes: string[];
	partial: boolean;
}

type Yaml = string | Yaml[] | { [key: string]: Yaml } | null;

function yamlScalar(text: string): Yaml {
	const t = pyStrip(text);
	if (
		t.length >= 2 &&
		t[0] === t[t.length - 1] &&
		(t[0] === '"' || t[0] === "'")
	)
		return t.slice(1, -1);
	if (t.startsWith("[") && t.endsWith("]"))
		return t
			.slice(1, -1)
			.split(",")
			.filter((part) => pyStrip(part) !== "")
			.map(yamlScalar);
	return t;
}

/** The little YAML guide pages use: `key: value`, and `key:` with a list or a map of such under it. */
function frontMatter(head: string): Record<string, Yaml> {
	const out: Record<string, Yaml> = {};
	let key: string | null = null;
	for (const line of head.split("\n")) {
		if (pyStrip(line) === "" || pyLstrip(line).startsWith("#")) continue;
		const indent = line.length - pyLstrip(line).length;
		const body = pyStrip(line);
		if (body.startsWith("- ") || body === "-") {
			if (key !== null) {
				if (!Array.isArray(out[key])) out[key] = [];
				const value = yamlScalar(body.slice(1));
				if (value !== "") (out[key] as Yaml[]).push(value);
			}
			continue;
		}
		const colon = body.indexOf(":");
		if (colon < 0) continue;
		const name = pyStrip(body.slice(0, colon));
		const rest = body.slice(colon + 1);
		if (indent === 0) {
			key = name;
			out[key] = pyStrip(rest) !== "" ? yamlScalar(rest) : null;
		} else if (key !== null) {
			const current = out[key];
			const map =
				typeof current === "object" &&
				current !== null &&
				!Array.isArray(current)
					? current
					: {};
			map[name] = yamlScalar(rest);
			out[key] = map;
		}
	}
	return out;
}

const DIGITS = /^\d+$/;

/** `mod:name`, `mod:name:meta`, `mod:name:*`, or `mod:name 1,2,5-9`, as the guide writes the items of a page. */
export function guideItem(value: Yaml): raw.GuideItem | null {
	const text = pyStrip(pyStr(value));
	const space = text.indexOf(" ");
	const name = space < 0 ? text : text.slice(0, space);
	const tail = space < 0 ? "" : text.slice(space + 1);
	const parts = name.split(":");
	if (parts.length < 2 || !parts[0] || !parts[1]) return null;
	const out: raw.GuideItem = { id: `${parts[0]}:${parts[1]}` };
	if (pyStrip(tail) !== "") {
		const metas: NonNullable<raw.GuideItem["metas"]> = [];
		for (const piece of tail.replaceAll(" ", "").split(",")) {
			const dash = piece.indexOf("-");
			const low = dash < 0 ? piece : piece.slice(0, dash);
			const high = dash < 0 ? "" : piece.slice(dash + 1);
			if (DIGITS.test(low) && (dash < 0 || DIGITS.test(high)))
				metas.push(dash < 0 ? Number(low) : [Number(low), Number(high)]);
		}
		if (metas.length > 0) out.metas = metas;
	} else if (parts.length >= 3 && DIGITS.test(parts[2] as string)) {
		out.meta = Number(parts[2]);
	}
	return out;
}

/** Python truthiness of a parsed value. */
const pyTruthy = (value: Yaml | undefined): boolean =>
	value !== undefined &&
	value !== null &&
	(typeof value === "string"
		? value !== ""
		: Array.isArray(value)
			? value.length > 0
			: Object.keys(value).length > 0);

const asList = (value: Yaml | undefined): Yaml[] =>
	value === undefined || value === null
		? []
		: Array.isArray(value)
			? value
			: [value];

/** Python's `str()` of a parsed value, for the scalar cases guide pages use. */
function pyStr(value: Yaml): string {
	if (typeof value === "string") return value;
	if (value === null) return "None";
	if (Array.isArray(value))
		return `[${value.map((v) => `'${pyStr(v)}'`).join(", ")}]`;
	return `{${Object.entries(value)
		.map(([k, v]) => `'${k}': '${pyStr(v)}'`)
		.join(", ")}}`;
}

/** Whitespace as Python's `str.strip()` sees it. */
const PY_SPACE =
	"[\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const LEADING = new RegExp(`^${PY_SPACE}+`, "u");
const TRAILING = new RegExp(`${PY_SPACE}+$`, "u");
export const pyLstrip = (s: string) => s.replace(LEADING, "");
export const pyRstrip = (s: string) => s.replace(TRAILING, "");
export const pyStrip = (s: string) => pyRstrip(pyLstrip(s));

const decode = (bytes: Buffer) => new TextDecoder("utf-8").decode(bytes);

/** One page's record from its file. */
function page(
	pack: string,
	book: string,
	lang: string,
	path: string,
	bytes: Buffer,
): raw.GuideRecord {
	const text = decode(bytes).replaceAll("\r\n", "\n").replaceAll("\r", "\n");
	const head = HEAD.exec(text);
	const meta = head === null ? {} : frontMatter(head[1] as string);
	const body = head === null ? text : text.slice(head[0].length);
	const navValue = meta.navigation;
	const nav =
		typeof navValue === "object" &&
		navValue !== null &&
		!Array.isArray(navValue)
			? navValue
			: {};
	const row: raw.GuideRecord = {
		pack,
		book,
		lang,
		path,
		items: [],
		quests: [],
		categories: [],
		text: body.replace(/^\n+|\n+$/g, ""),
	};
	const h1 = H1.exec(body)?.[1];
	const title = pyTruthy(nav.title) ? pyStr(nav.title as Yaml) : h1;
	if (title) row.title = title;
	if (pyTruthy(nav.parent)) row.parent = pyStr(nav.parent as Yaml);
	const position = nav.position === undefined ? "" : pyStr(nav.position);
	if (/^-?\d+$/.test(position)) row.position = Number.parseInt(position, 10);
	const icon = pyTruthy(nav.icon) ? guideItem(nav.icon as Yaml) : null;
	if (icon !== null) row.icon = icon;
	row.items = [...asList(meta.item_ids), ...asList(meta.item_id)]
		.map(guideItem)
		.filter((i): i is raw.GuideItem => i !== null);
	row.quests = asList(meta.quest_ids).map(pyStr);
	row.categories = asList(meta.categories).map(pyStr);
	for (const key of ["author", "date"] as const) {
		const v = meta[key];
		if (typeof v === "string" && v !== "") row[key] = v;
	}
	return row;
}

/** Every page of the pack's guide packs (`config/guidenh/*.zip`), or `null` when the pack has none. */
export async function readGuide(zip: Zip): Promise<Guide | null> {
	const inner = zip.names
		.filter(
			(n) =>
				`/${n}`.includes(`/${GUIDE_DIR}`) && n.toLowerCase().endsWith(".zip"),
		)
		.sort(compareStrings);
	if (inner.length === 0) return null;
	const rows = new Map<string, raw.GuideRecord>();
	const notTaken = new Map<string, number>();
	const notes: string[] = [];
	let partial = false;
	for (const name of inner) {
		const file = name.slice(name.lastIndexOf("/") + 1);
		let pack: Zip;
		try {
			pack = await Zip.fromBuffer(await zip.read(name));
		} catch (error) {
			notes.push(
				`${file}: not readable as a zip (${(error as Error).message})`,
			);
			partial = true;
			continue;
		}
		try {
			let version: string | undefined;
			if (pack.has("pack.mcmeta")) {
				try {
					const info = JSON.parse(
						decode(await pack.read("pack.mcmeta")).replace(/^﻿/, ""),
					);
					const v = info?.gtnh_resource_pack_updater?.pack_version;
					if (v) version = String(v);
				} catch {
					// No version: the pack is still read.
				}
			}
			notes.push(version === undefined ? file : `${file}: version ${version}`);
			for (const entry of pack.names) {
				if (entry.endsWith("/")) continue;
				const m = PAGE.exec(entry);
				if (m === null) {
					if (entry.includes("/guidenh/")) {
						const base = entry.slice(entry.lastIndexOf("/") + 1);
						const kind = base.includes(".")
							? entry.slice(entry.lastIndexOf(".") + 1).toLowerCase()
							: "other";
						notTaken.set(kind, (notTaken.get(kind) ?? 0) + 1);
					}
					continue;
				}
				const [, book = "", lang = "", path = ""] = m;
				// A later pack replaces the page of an earlier one.
				rows.set(
					`${book}\u0000${lang}\u0000${path}`,
					page(file, book, lang, path, await pack.read(entry)),
				);
			}
		} finally {
			pack.close();
		}
	}
	if (notTaken.size > 0)
		notes.push(
			`not taken: ${[...notTaken]
				.sort(([a], [b]) => compareStrings(a, b))
				.map(([kind, n]) => `${n} ${kind}`)
				.join(", ")}`,
		);
	const pages = [...rows]
		.sort(([a], [b]) => compareStrings(a, b))
		.map(([, row]) => row);
	return { pages, notes, partial };
}
