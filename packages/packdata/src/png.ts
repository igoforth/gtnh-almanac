import { PNG } from "pngjs";

/** An image as 8-bit straight-alpha RGBA, row by row from the top left. */
export interface Rgba {
	width: number;
	height: number;
	data: Buffer;
}

/** Any PNG (palette, grey, 16-bit, interlaced) as 8-bit RGBA. */
export function decodePng(bytes: Uint8Array): Rgba {
	const png = PNG.sync.read(Buffer.from(bytes));
	return { width: png.width, height: png.height, data: png.data };
}

/** 8-bit RGBA PNG; the same pixels always give the same bytes. */
export function encodePng(image: Rgba): Buffer {
	const png = new PNG({ width: image.width, height: image.height });
	png.data = image.data;
	return PNG.sync.write(png, {
		colorType: 6,
		inputColorType: 6,
		bitDepth: 8,
		inputHasAlpha: true,
		deflateLevel: 9,
	});
}

/** A transparent `width × height` image. */
export function blank(width: number, height: number): Rgba {
	return { width, height, data: Buffer.alloc(width * height * 4) };
}

/**
 * Shrinks a square by averaging each `k × k` block, colours weighted by opacity so a clear pixel does not
 * darken its neighbours (alu `tile_of`).
 */
function average(src: Rgba, side: number, size: number): Buffer {
	const out = Buffer.alloc(size * size * 4);
	const k = side / size;
	for (let ty = 0; ty < size; ty++) {
		for (let tx = 0; tx < size; tx++) {
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let y = ty * k; y < ty * k + k; y++) {
				let o = (y * src.width + tx * k) * 4;
				for (let x = 0; x < k; x++, o += 4) {
					const alpha = src.data[o + 3] as number;
					r += (src.data[o] as number) * alpha;
					g += (src.data[o + 1] as number) * alpha;
					b += (src.data[o + 2] as number) * alpha;
					a += alpha;
				}
			}
			const o = (ty * size + tx) * 4;
			if (a > 0) {
				out[o] = Math.floor((r + Math.floor(a / 2)) / a);
				out[o + 1] = Math.floor((g + Math.floor(a / 2)) / a);
				out[o + 2] = Math.floor((b + Math.floor(a / 2)) / a);
			}
			out[o + 3] = Math.floor((a + Math.floor((k * k) / 2)) / (k * k));
		}
	}
	return out;
}

/**
 * One `size × size` block texture tile, as alu's `tile_of` makes it: the square at the top (an animation's
 * first frame), shrunk by averaging when it is a whole multiple bigger, sampled to the nearest pixel otherwise.
 */
export function textureTile(src: Rgba, size: number): Buffer {
	const side = Math.min(src.width, src.height);
	const out = Buffer.alloc(size * size * 4);
	if (side === size) {
		for (let y = 0; y < size; y++)
			src.data.copy(
				out,
				y * size * 4,
				y * src.width * 4,
				y * src.width * 4 + size * 4,
			);
		return out;
	}
	if (side % size === 0) return average(src, side, size);
	for (let ty = 0; ty < size; ty++) {
		for (let tx = 0; tx < size; tx++) {
			const o =
				(Math.floor((ty * side) / size) * src.width +
					Math.floor((tx * side) / size)) *
				4;
			src.data.copy(out, (ty * size + tx) * 4, o, o + 4);
		}
	}
	return out;
}

/**
 * An icon fitted into a `cell × cell` square: as it is when it has that size, averaged down when it is a square
 * a whole multiple bigger, otherwise scaled to the nearest pixel with its aspect kept and centred.
 */
export function iconCell(src: Rgba, cell: number): Buffer {
	if (src.width === cell && src.height === cell) return src.data;
	if (src.width === src.height && src.width % cell === 0)
		return average(src, src.width, cell);
	const out = Buffer.alloc(cell * cell * 4);
	const scale = cell / Math.max(src.width, src.height);
	const w = Math.max(1, Math.round(src.width * scale));
	const h = Math.max(1, Math.round(src.height * scale));
	const left = Math.floor((cell - w) / 2);
	const top = Math.floor((cell - h) / 2);
	for (let y = 0; y < h; y++) {
		const sy = Math.min(src.height - 1, Math.floor((y * src.height) / h));
		for (let x = 0; x < w; x++) {
			const sx = Math.min(src.width - 1, Math.floor((x * src.width) / w));
			const o = (sy * src.width + sx) * 4;
			src.data.copy(out, ((top + y) * cell + left + x) * 4, o, o + 4);
		}
	}
	return out;
}

/** Copies a `size × size` tile into `sheet` with its top-left corner at (x, y). */
export function blit(
	sheet: Rgba,
	tile: Buffer,
	size: number,
	x: number,
	y: number,
): void {
	for (let row = 0; row < size; row++)
		tile.copy(
			sheet.data,
			((y + row) * sheet.width + x) * 4,
			row * size * 4,
			(row + 1) * size * 4,
		);
}
