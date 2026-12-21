import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareStrings } from "@gtnh-almanac/schema";
import type { z } from "zod";
import {
	AtlasFile,
	BlockRow,
	CarvingRow,
	GuideRow,
	HandlersFile,
	IconsFile,
	ItemRow,
	MetaFile,
	QuestLinesFile,
	QuestRow,
	RecipeRow,
	StructureRow,
	TooltipRow,
} from "./contract.ts";
import { fileExists } from "./files.ts";
import { ICON_CELL, ICON_COLUMNS, ICON_ROWS } from "./icons.ts";
import { itemsSha1 } from "./items.ts";

export interface CheckResult {
	/** Every way the directory breaks the contract; empty when it conforms. */
	errors: string[];
	/** Rows per file present. */
	rows: Record<string, number>;
}

/** Errors reported per file before the rest are only counted. */
const MAX_PER_FILE = 20;

/** The width and height a PNG's IHDR states. */
function pngSize(bytes: Buffer): { width: number; height: number } | null {
	if (bytes.length < 24 || bytes.readUInt32BE(12) !== 0x49484452) return null;
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * Checks a packdata directory against the contract: each file against its schema, then the rules that span
 * files: one item ordering for icons and tooltips (`itemsSha1`, `count`), handler keys and per-page counts,
 * recipe-key order, structure runs, and the atlas geometry. Files that are absent are not errors.
 */
export function checkPackdata(dir: string): CheckResult {
	const errors: string[] = [];
	const rows: Record<string, number> = {};
	const has = (file: string) => fileExists(join(dir, file));
	const text = (file: string) => readFileSync(join(dir, file), "utf8");

	const jsonl = <T>(file: string, schema: z.ZodType<T>): T[] | null => {
		if (!has(file)) return null;
		const body = text(file);
		if (body.length > 0 && !body.endsWith("\n"))
			errors.push(`${file}: does not end with a newline`);
		const out: T[] = [];
		let bad = 0;
		body.split("\n").forEach((line, n) => {
			if (line === "") return;
			let value: unknown;
			try {
				value = JSON.parse(line);
			} catch (error) {
				if (bad++ < MAX_PER_FILE)
					errors.push(`${file}:${n + 1}: ${(error as Error).message}`);
				return;
			}
			const parsed = schema.safeParse(value);
			if (parsed.success) out.push(parsed.data);
			else if (bad++ < MAX_PER_FILE)
				errors.push(
					`${file}:${n + 1}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
				);
		});
		if (bad > MAX_PER_FILE)
			errors.push(`${file}: ${bad - MAX_PER_FILE} more bad lines`);
		if (out.length === 0) errors.push(`${file}: written without rows`);
		rows[file] = out.length;
		return out;
	};
	const json = <T>(file: string, schema: z.ZodType<T>): T | null => {
		if (!has(file)) return null;
		let value: unknown;
		try {
			value = JSON.parse(text(file));
		} catch (error) {
			errors.push(`${file}: ${(error as Error).message}`);
			return null;
		}
		const parsed = schema.safeParse(value);
		if (!parsed.success) {
			errors.push(
				`${file}: ${parsed.error.issues
					.slice(0, MAX_PER_FILE)
					.map((i) => `${i.path.join(".")} ${i.message}`)
					.join("; ")}`,
			);
			return null;
		}
		rows[file] = Array.isArray(parsed.data) ? parsed.data.length : 1;
		return parsed.data;
	};

	const items = jsonl("items.jsonl", ItemRow);
	const lineOf = new Map<string, number>();
	items?.forEach((item, n) => {
		const key = `${item.id}/${item.meta}`;
		if (lineOf.has(key)) errors.push(`items.jsonl:${n + 1}: ${key} again`);
		else lineOf.set(key, n);
	});
	const sha1 = items === null ? null : itemsSha1(items);

	const meta = json("meta.json", MetaFile);
	const handlers = json("handlers.json", HandlersFile);
	const recipes = jsonl("recipes.jsonl", RecipeRow);
	if (recipes !== null && handlers === null)
		errors.push("recipes.jsonl: written without handlers.json");
	if (handlers !== null && recipes !== null) {
		const counts = new Map<string, number>();
		for (const h of handlers) {
			if (counts.has(h.key)) errors.push(`handlers.json: key ${h.key} again`);
			counts.set(h.key, 0);
		}
		recipes.forEach((r, n) => {
			const count = counts.get(r.h);
			if (count === undefined)
				errors.push(
					`recipes.jsonl:${n + 1}: page ${r.h} is not in handlers.json`,
				);
			else counts.set(r.h, count + 1);
			const previous = recipes[n - 1];
			if (previous !== undefined && compareStrings(previous.key, r.key) >= 0)
				errors.push(
					`recipes.jsonl:${n + 1}: key ${r.key} is not after ${previous.key}`,
				);
		});
		for (const h of handlers)
			if (counts.get(h.key) !== h.recipes)
				errors.push(
					`handlers.json: ${h.key} says ${h.recipes} recipes, recipes.jsonl has ${counts.get(h.key)}`,
				);
	}

	const structures = jsonl("structures.jsonl", StructureRow);
	structures?.forEach((s, n) => {
		const [sx, sy, sz] = s.size;
		let covered = 0;
		for (let i = 0; i + 1 < s.runs.length; i += 2) {
			if ((s.runs[i] as number) >= s.palette.length)
				errors.push(
					`structures.jsonl:${n + 1}: runs name palette entry ${s.runs[i]}`,
				);
			covered += s.runs[i + 1] as number;
		}
		if (s.runs.length % 2 !== 0 || covered !== sx * sy * sz)
			errors.push(
				`structures.jsonl:${n + 1}: runs cover ${covered} of ${sx * sy * sz} cells`,
			);
		const air = s.palette[0];
		if (air?.id !== "minecraft:air" || air.meta !== 0)
			errors.push(`structures.jsonl:${n + 1}: palette entry 0 is not air`);
	});
	jsonl("carving.jsonl", CarvingRow);
	jsonl("blocks.jsonl", BlockRow);

	const tooltips = jsonl("tooltips.jsonl", TooltipRow);
	if (tooltips !== null) {
		if (items === null)
			errors.push("tooltips.jsonl: written without items.jsonl");
		let last = -1;
		tooltips.forEach((t, n) => {
			const line = lineOf.get(`${t.id}/${t.meta}`);
			if (line === undefined)
				errors.push(
					`tooltips.jsonl:${n + 1}: ${t.id}/${t.meta} has no line in items.jsonl`,
				);
			else if (line <= last)
				errors.push(`tooltips.jsonl:${n + 1}: out of items.jsonl order`);
			else last = line;
		});
		if (meta?.tooltips === undefined)
			errors.push("meta.json: no tooltips section for tooltips.jsonl");
		else if (meta.tooltips.itemsSha1 !== sha1)
			errors.push(
				"meta.json: tooltips.itemsSha1 is not the sha1 of items.jsonl",
			);
	}

	const icons = json("icons/icons.json", IconsFile);
	if (icons !== null) {
		if (items === null)
			errors.push("icons/icons.json: written without items.jsonl");
		else {
			if (icons.count !== items.length)
				errors.push(
					`icons/icons.json: count ${icons.count}, items.jsonl has ${items.length} lines`,
				);
			if (icons.itemsSha1 !== sha1)
				errors.push(
					"icons/icons.json: itemsSha1 is not the sha1 of items.jsonl",
				);
		}
		if (
			icons.cell !== ICON_CELL ||
			icons.columns !== ICON_COLUMNS ||
			icons.rows !== ICON_ROWS
		)
			errors.push("icons/icons.json: not alu's 64 × 64 cells of 32 px");
		const per = icons.columns * icons.rows;
		if (icons.files.length !== Math.ceil(icons.count / per))
			errors.push(
				`icons/icons.json: ${icons.files.length} sheets for ${icons.count} icons`,
			);
		for (const file of icons.files) {
			if (!has(`icons/${file}`)) {
				errors.push(`icons/${file}: missing`);
				continue;
			}
			const size = pngSize(readFileSync(join(dir, "icons", file)));
			if (
				size === null ||
				size.width !== icons.columns * icons.cell ||
				size.height !== icons.rows * icons.cell
			)
				errors.push(`icons/${file}: not a ${icons.columns * icons.cell}² PNG`);
		}
		icons.missing.forEach((n, i) => {
			if (n >= icons.count || (i > 0 && n <= (icons.missing[i - 1] as number)))
				errors.push(
					`icons/icons.json: missing is not ascending line numbers below count (${n})`,
				);
		});
	}

	const atlas = json("textures/atlas.json", AtlasFile);
	if (atlas !== null) {
		if (!has("textures/atlas.png")) errors.push("textures/atlas.png: missing");
		else {
			const size = pngSize(readFileSync(join(dir, "textures", "atlas.png")));
			if (
				size === null ||
				size.width !== atlas.columns * atlas.tile ||
				size.height !== atlas.rows * atlas.tile
			)
				errors.push("textures/atlas.png: not columns × rows tiles");
		}
		for (const [name, n] of Object.entries(atlas.tiles))
			if (n >= atlas.columns * atlas.rows)
				errors.push(`textures/atlas.json: ${name} is outside the atlas`);
	}

	const quests = jsonl("quests.jsonl", QuestRow);
	const lines = json("questlines.json", QuestLinesFile);
	if ((quests === null) !== (lines === null))
		errors.push("quests.jsonl and questlines.json are written together");
	if (quests !== null && meta?.quests === undefined)
		errors.push("meta.json: no quests section for quests.jsonl");
	const guide = jsonl("guide.jsonl", GuideRow);
	guide?.forEach((page, n) => {
		const previous = guide[n - 1];
		if (
			previous !== undefined &&
			(compareStrings(previous.book, page.book) ||
				compareStrings(previous.lang, page.lang) ||
				compareStrings(previous.path, page.path)) >= 0
		)
			errors.push(`guide.jsonl:${n + 1}: not sorted by book, language, path`);
	});

	if (meta !== null)
		for (const file of meta.almanac.files)
			if (!has(file)) errors.push(`meta.json: lists ${file}, which is missing`);
	return { errors, rows };
}
