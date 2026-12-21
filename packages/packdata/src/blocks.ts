import type { BlockRow } from "./contract.ts";
import { JsonLines, type WrittenFile } from "./files.ts";
import type { Forms, Pair } from "./forms.ts";
import { PRIMARY_LANG, type Source } from "./source.ts";

const rgb = (c: number): [number, number, number] => [
	(c >> 16) & 0xff,
	(c >> 8) & 0xff,
	c & 0xff,
];

/**
 * A texture as `IIcon.getIconName()` spells it, which is how alu's `blocks.jsonl` and `atlas.json` name
 * textures: vanilla ones without the `minecraft:` domain (`stone`, `wool_colored_red`), others with theirs.
 */
export function textureName(texture: string): string {
	return texture.startsWith("minecraft:")
		? texture.slice("minecraft:".length)
		: texture;
}

export interface BlockStats {
	file: WrittenFile;
	/** Rows whose meta is not a placed meta (0–15), which the brain would reject. */
	outOfRange: number;
	/** Texture names the rows use, in row order, each once. */
	textures: string[];
}

/** `blocks.jsonl` from the `blocks` table, in item-list order. */
export function writeBlocks(
	src: Source,
	forms: Forms,
	outDir: string,
): BlockStats | null {
	const rows = src.data
		.prepare(
			"SELECT subject, color, color_top, light, falls, texture, texture_top FROM blocks",
		)
		.all() as {
		subject: number;
		color: number;
		color_top: number | null;
		light: number;
		falls: number;
		texture: string;
		texture_top: string | null;
	}[];
	let outOfRange = 0;
	const blocks: { pair: Pair; row: BlockRow }[] = [];
	for (const r of rows) {
		const pair = forms.pair(r.subject);
		if (pair === null) continue;
		const [id, meta] = pair;
		if (meta > 15) {
			outOfRange++;
			continue;
		}
		const name = src.name(r.subject);
		const en =
			src.lang === PRIMARY_LANG ? undefined : src.englishName(r.subject);
		const tex = textureName(r.texture);
		const texTop =
			r.texture_top === null ? undefined : textureName(r.texture_top);
		const row: BlockRow = {
			id,
			meta,
			...(name === undefined ? {} : { name }),
			...(en === undefined || en === name ? {} : { en }),
			color: rgb(r.color),
			...(r.color_top === null || r.color_top === r.color
				? {}
				: { top: rgb(r.color_top) }),
			tex,
			...(texTop === undefined || texTop === tex ? {} : { texTop }),
			...(r.falls === 1 ? { falls: true as const } : {}),
			...(r.light > 0 ? { light: r.light } : {}),
		};
		blocks.push({ pair, row });
	}
	if (blocks.length === 0) return null;
	blocks.sort((a, b) => forms.byLine(a.pair, b.pair));
	const out = new JsonLines(outDir, "blocks.jsonl");
	const textures = new Set<string>();
	for (const { row } of blocks) {
		out.add(row);
		textures.add(row.tex);
		if (row.texTop !== undefined) textures.add(row.texTop);
	}
	return { file: out.close(), outOfRange, textures: [...textures] };
}
