import { createHash } from "node:crypto";
import { join } from "node:path";
import { compareStrings } from "@gtnh-almanac/schema";
import { textureName } from "./blocks.ts";
import type { AtlasFile } from "./contract.ts";
import { type WrittenFile, writeBytes, writeJson } from "./files.ts";
import { blank, blit, decodePng, encodePng, textureTile } from "./png.ts";
import type { Source } from "./source.ts";

/** alu's atlas geometry (PACKDATA "Block textures"): 16 px tiles (its default), 64 per row. */
const TEXTURE_TILE = 16;
const TEXTURE_COLUMNS = 64;

export interface TextureStats {
	files: WrittenFile[];
	atlas: AtlasFile;
}

/**
 * `textures/atlas.png` and `textures/atlas.json` from `block_textures`, with alu's choice of textures
 * (`make-packdata.py textures`): the ones `blocks.jsonl` names, in its order, then every vanilla block texture
 * (top level of `assets/minecraft/textures/blocks/`) by name, which the brain draws common blocks the colour
 * table leaves out with. A name is matched as written, else in any case, as alu matches jar paths. A named
 * texture the store lacks, or whose PNG does not decode, is listed in `missing`.
 */
export function writeTextures(
	src: Source,
	named: readonly string[],
	outDir: string,
): TextureStats | null {
	const images = src.images;
	if (images === null || !src.hasTable("block_textures", "images")) return null;
	const stored = new Map<string, string>();
	for (const row of images
		.prepare("SELECT texture, image FROM block_textures ORDER BY texture")
		.iterate() as Iterable<{ texture: string; image: string }>)
		stored.set(textureName(row.texture), row.image);
	if (stored.size === 0) return null;
	const anyCase = new Map<string, string>();
	for (const [name, image] of stored)
		if (!anyCase.has(name.toLowerCase()))
			anyCase.set(name.toLowerCase(), image);
	const png = images.prepare("SELECT png FROM images WHERE sha256 = ?");

	const wanted = [...new Set(named)];
	const seen = new Set(wanted);
	wanted.push(
		...[...stored.keys()]
			.filter((t) => !t.includes(":") && !t.includes("/") && !seen.has(t))
			.sort(compareStrings),
	);
	const tiles: Buffer[] = [];
	const index: Record<string, number> = {};
	const missing: string[] = [];
	for (const name of wanted) {
		const image = stored.get(name) ?? anyCase.get(name.toLowerCase());
		const blob =
			image === undefined
				? undefined
				: (png.get(image) as { png: Uint8Array } | undefined)?.png;
		if (blob === undefined) {
			missing.push(name);
			continue;
		}
		try {
			tiles.push(textureTile(decodePng(blob), TEXTURE_TILE));
		} catch {
			missing.push(name);
			continue;
		}
		index[name] = tiles.length - 1;
	}
	if (tiles.length === 0) return null;
	const columns = Math.min(TEXTURE_COLUMNS, tiles.length);
	const rows = Math.ceil(tiles.length / columns);
	const sheet = blank(columns * TEXTURE_TILE, rows * TEXTURE_TILE);
	tiles.forEach((tile, n) =>
		blit(
			sheet,
			tile,
			TEXTURE_TILE,
			(n % columns) * TEXTURE_TILE,
			Math.floor(n / columns) * TEXTURE_TILE,
		),
	);
	const bytes = encodePng(sheet);
	const atlas: AtlasFile = {
		format: 1,
		generatedAt: createHash("sha256").update(bytes).digest("hex").slice(0, 16),
		tile: TEXTURE_TILE,
		columns,
		rows,
		tiles: index,
		missing,
	};
	const dir = join(outDir, "textures");
	return {
		files: [
			{
				...writeBytes(dir, "atlas.png", bytes, tiles.length),
				file: "textures/atlas.png",
			},
			{
				...writeJson(dir, "atlas.json", atlas, tiles.length),
				file: "textures/atlas.json",
			},
		],
		atlas,
	};
}
