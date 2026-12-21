import { createHash } from "node:crypto";
import { compareStrings, raw } from "@gtnh-almanac/schema";
import { BadImage, decodePng, encodePng, tileOf } from "./png.ts";
import { Zip } from "./zip.ts";

// Block textures, ported from alu's `make-packdata.py textures`. alu takes the textures `blocks.jsonl` names plus the
// vanilla ones; the static stage cannot see the game's block table, so it takes every block texture, and the
// builder and the packdata emitter select. Each texture becomes 16 px tiles, one per animation frame.

const TEXTURE = /^assets\/([^/]+)\/textures\/blocks\/(.+)\.png$/isu;

export interface TextureSource {
	/** What the records name as the jar: its entry name in the client zip, or the vanilla jar's library name. */
	label: string;
	open: () => Promise<Zip>;
}

export interface Textures {
	records: raw.TextureRecord[];
	/** sha256 → PNG tile strip, the entries of `textures.zip`. */
	pngs: Map<string, Buffer>;
	notes: string[];
}

const decode = (bytes: Buffer) => new TextDecoder("utf-8").decode(bytes);

/**
 * JSON as Minecraft reads `.mcmeta` (Gson, lenient), as far as packs need it: a comma before `]` or `}` is
 * dropped. Gson reads an omitted array element as null and the game skips null frames, so the result agrees.
 */
function lenientJson(text: string): unknown {
	let out = "";
	let inString = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i] as string;
		if (inString) {
			out += c;
			if (c === "\\") out += text[++i] ?? "";
			else if (c === '"') inString = false;
			continue;
		}
		if (c === '"') inString = true;
		else if (c === ",") {
			let j = i + 1;
			while (j < text.length && /\s/.test(text[j] as string)) j++;
			if (text[j] === "]" || text[j] === "}") continue;
		}
		out += c;
	}
	return JSON.parse(out);
}

/** The `animation` section of a `.png.mcmeta` (the decoder has dropped any byte-order mark); `null` when there is none. */
function animationOf(text: string): raw.TextureAnimation | null {
	const doc = lenientJson(text);
	if (typeof doc !== "object" || doc === null || !("animation" in doc))
		return null;
	const a = (doc as { animation: unknown }).animation;
	if (typeof a !== "object" || a === null) return null;
	const section = a as Record<string, unknown>;
	const out: raw.TextureAnimation = {};
	const int = (v: unknown) =>
		Number.isSafeInteger(v) ? (v as number) : undefined;
	const frametime = int(section.frametime);
	if (frametime !== undefined) out.frametime = frametime;
	const width = int(section.width);
	if (width !== undefined) out.width = width;
	const height = int(section.height);
	if (height !== undefined) out.height = height;
	if (typeof section.interpolate === "boolean")
		out.interpolate = section.interpolate;
	if (Array.isArray(section.frames)) {
		const frames: NonNullable<raw.TextureAnimation["frames"]> = [];
		for (const f of section.frames) {
			if (Number.isSafeInteger(f) && (f as number) >= 0)
				frames.push(f as number);
			else if (typeof f === "object" && f !== null) {
				const index = int((f as Record<string, unknown>).index);
				const time = int((f as Record<string, unknown>).time);
				if (index !== undefined && index >= 0)
					frames.push(time === undefined ? { index } : { index, time });
			}
		}
		out.frames = frames;
	}
	return raw.TextureAnimation.parse(out);
}

/**
 * One texture as a strip of 16 px tiles. An animated texture (one with an `animation` section) has
 * `height / width` square frames, each tiled on its own; any other texture is its top square, as alu takes it.
 */
function tiles(
	png: Buffer,
	animated: boolean,
): { strip: Buffer; frames: number; width: number; height: number } {
	const image = decodePng(png);
	const { width, height } = image;
	const frames = animated && width <= height ? Math.floor(height / width) : 1;
	const size = raw.TEXTURE_TILE;
	const pixels = new Uint8Array(size * size * 4 * frames);
	if (frames === 1) pixels.set(tileOf(image, size));
	else
		for (let f = 0; f < frames; f++) {
			const frame = image.pixels.subarray(
				f * width * width * 4,
				(f + 1) * width * width * 4,
			);
			pixels.set(
				tileOf({ width, height: width, pixels: frame }, size),
				f * size * size * 4,
			);
		}
	return {
		strip: encodePng({ width: size, height: size * frames, pixels }),
		frames,
		width,
		height,
	};
}

/**
 * Every block texture in the sources, in priority order: the first source that has a file wins, and its
 * `.png.mcmeta` comes from the first source at or before it that has one, as the game's resource manager picks it.
 */
export async function readTextures(
	sources: readonly TextureSource[],
): Promise<Textures> {
	const records = new Map<string, raw.TextureRecord>();
	const pngs = new Map<string, Buffer>();
	const mcmetas = new Map<string, Buffer>();
	const notes: string[] = [];
	let unnamed = 0;
	let shadowed = 0;
	let jars = 0;
	let animated = 0;
	let badMeta = 0;
	const take = (
		texture: string,
		source: string,
		png: Buffer,
		mcmeta: Buffer | undefined,
	) => {
		let animation: raw.TextureAnimation | null = null;
		if (mcmeta !== undefined) {
			try {
				animation = animationOf(decode(mcmeta));
			} catch {
				badMeta++;
			}
		}
		try {
			const t = tiles(png, animation !== null);
			const sha = createHash("sha256").update(t.strip).digest("hex");
			pngs.set(sha, t.strip);
			const record: raw.TextureRecord = {
				texture,
				source,
				png: sha,
				frames: t.frames,
				width: t.width,
				height: t.height,
			};
			if (animation !== null) {
				record.animation = animation;
				animated++;
			}
			records.set(texture, record);
		} catch (error) {
			if (!(error instanceof BadImage) && !(error instanceof RangeError))
				throw error;
			records.set(texture, { texture, source, error: error.message });
		}
	};
	for (const source of sources) {
		let zip: Zip;
		try {
			zip = await source.open();
		} catch (error) {
			notes.push(
				`${source.label}: skipped, not readable as a zip (${(error as Error).message})`,
			);
			continue;
		}
		try {
			const own = zip.names.filter(
				(n) =>
					n.startsWith("assets/") &&
					n.includes("/textures/blocks/") &&
					!n.endsWith("/"),
			);
			if (own.some((n) => n.toLowerCase().endsWith(".png"))) jars++;
			// This jar's .mcmeta files count for its own textures, so they are read first.
			for (const name of own)
				if (name.endsWith(".mcmeta") && !mcmetas.has(name))
					mcmetas.set(name, await zip.read(name));
			for (const name of own) {
				if (!name.toLowerCase().endsWith(".png")) continue;
				const m = TEXTURE.exec(name);
				if (m === null) {
					unnamed++;
					continue;
				}
				// The game lower-cases the domain of a texture name.
				const key = `${(m[1] as string).toLowerCase()}:${m[2] as string}`;
				if (records.has(key)) {
					shadowed++;
					continue;
				}
				take(
					key,
					source.label,
					await zip.read(name),
					mcmetas.get(`${name}.mcmeta`),
				);
			}
		} finally {
			zip.close();
		}
	}
	const sorted = [...records.values()].sort((a, b) =>
		compareStrings(a.texture, b.texture),
	);
	const failed = sorted.filter((r) => "error" in r).length;
	notes.unshift(
		`${sorted.length} textures from ${jars} jars: ${animated} animated, ${failed} not decodable`,
	);
	if (shadowed > 0) notes.push(`${shadowed} files shadowed by an earlier jar`);
	if (unnamed > 0)
		notes.push(
			`${unnamed} PNGs under textures/blocks/ outside assets/<domain>/ left out`,
		);
	if (badMeta > 0)
		notes.push(
			`${badMeta} .png.mcmeta files not readable as JSON, taken as not animated`,
		);
	return { records: sorted, pngs, notes };
}
