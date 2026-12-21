import { createHash } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { IconsFile } from "./contract.ts";
import { type WrittenFile, writeBytes, writeJson } from "./files.ts";
import type { ItemTable } from "./items.ts";
import { blank, blit, decodePng, encodePng, iconCell } from "./png.ts";
import type { Source } from "./source.ts";

/** alu's sheet geometry (PACKDATA "Item icons"): 2048² sheets of 64 × 64 cells of 32 px. */
export const ICON_CELL = 32;
export const ICON_COLUMNS = 64;
export const ICON_ROWS = 64;
/** alu keeps at most this many `[line, reason]` pairs in `errors`. */
const MAX_ERRORS = 200;

const sheetName = (n: number) => `icons-${String(n).padStart(3, "0")}.png`;

/** Where line `n`'s icon is: its sheet, and the top-left pixel of its cell (PACKDATA "Finding an item's cell"). */
export function iconCellOf(n: number): { sheet: number; x: number; y: number } {
	const per = ICON_COLUMNS * ICON_ROWS;
	const i = n % per;
	return {
		sheet: Math.floor(n / per),
		x: (i % ICON_COLUMNS) * ICON_CELL,
		y: Math.floor(i / ICON_COLUMNS) * ICON_CELL,
	};
}

export interface IconStats {
	files: WrittenFile[];
	manifest: IconsFile;
}

/**
 * `icons/icons-NNN.png` and `icons/icons.json`: line n of `items.jsonl` is cell n, drawn from the icon of the
 * subject that line shows. A line with no icon (an `icon_gaps` row, or none at all) is a transparent cell listed
 * in `missing`; `failed` counts the gaps recorded as a render error.
 */
export function writeIcons(
	src: Source,
	items: ItemTable,
	outDir: string,
): IconStats | null {
	const images = src.images;
	if (images === null || items.lines.length === 0) return null;
	const icons = new Map<string, string>();
	for (const row of images
		.prepare("SELECT kind, key, image FROM icons")
		.iterate() as Iterable<{ kind: string; key: string; image: string }>)
		icons.set(`${row.kind}:${row.key}`, row.image);
	if (icons.size === 0) return null;
	const gaps = new Map<string, string>();
	for (const row of images
		.prepare("SELECT kind, key, reason FROM icon_gaps")
		.iterate() as Iterable<{ kind: string; key: string; reason: string }>)
		gaps.set(`${row.kind}:${row.key}`, row.reason);
	const png = images.prepare("SELECT png FROM images WHERE sha256 = ?");

	const dir = join(outDir, "icons");
	const per = ICON_COLUMNS * ICON_ROWS;
	const count = items.lines.length;
	const sheets = Math.ceil(count / per);
	const missing: number[] = [];
	const errors: [number, string][] = [];
	const files: WrittenFile[] = [];
	const names: string[] = [];
	const digest = createHash("sha256").update(items.sha1);
	for (let s = 0; s < sheets; s++) {
		const sheet = blank(ICON_COLUMNS * ICON_CELL, ICON_ROWS * ICON_CELL);
		let drawn = 0;
		for (let n = s * per; n < Math.min(count, (s + 1) * per); n++) {
			const form = src.subject((items.lines[n] as { form: number }).form);
			const ref = `${form.kind}:${form.key}`;
			const image = icons.get(ref);
			const blob =
				image === undefined
					? undefined
					: (png.get(image) as { png: Uint8Array } | undefined)?.png;
			if (blob === undefined) {
				missing.push(n);
				if (gaps.get(ref) === "error") errors.push([n, "render error"]);
				continue;
			}
			let cell: Buffer;
			try {
				cell = iconCell(decodePng(blob), ICON_CELL);
			} catch (error) {
				missing.push(n);
				errors.push([n, `unreadable PNG: ${(error as Error).message}`]);
				continue;
			}
			const at = iconCellOf(n);
			blit(sheet, cell, ICON_CELL, at.x, at.y);
			drawn++;
		}
		const bytes = encodePng(sheet);
		digest.update(bytes);
		const name = sheetName(s);
		names.push(name);
		files.push({
			...writeBytes(dir, name, bytes, drawn),
			file: `icons/${name}`,
		});
	}
	// Sheets of an earlier, longer icon set would be read past the new count; they go.
	for (const entry of readdirSync(dir))
		if (/^icons-\d{3}\.png$/.test(entry) && !names.includes(entry))
			rmSync(join(dir, entry));

	const manifest: IconsFile = {
		format: 1,
		generatedAt: digest.digest("hex").slice(0, 16),
		cell: ICON_CELL,
		columns: ICON_COLUMNS,
		rows: ICON_ROWS,
		count,
		itemsSha1: items.sha1,
		files: names,
		missing,
		failed: errors.length,
		...(errors.length > 0 ? { errors: errors.slice(0, MAX_ERRORS) } : {}),
	};
	files.push({
		...writeJson(dir, "icons.json", manifest, count),
		file: "icons/icons.json",
	});
	return { files, manifest };
}
