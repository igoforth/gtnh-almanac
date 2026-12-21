import { crc32, deflateSync, inflateSync } from "node:zlib";

// PNG reading and writing for block textures, ported from alu's make-packdata.py (`decode_png`, `encode_png`,
// `tile_of`): every colour type and bit depth, interlaced or not, read into 8-bit RGBA.

export class BadImage extends Error {}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Adam7: where each pass starts and how far apart its pixels are (x start, y start, x step, y step). */
const ADAM7 = [
	[0, 0, 8, 8],
	[4, 0, 8, 8],
	[0, 4, 4, 8],
	[2, 0, 4, 4],
	[0, 2, 2, 4],
	[1, 0, 2, 2],
	[0, 1, 1, 2],
] as const;
const CHANNELS: Readonly<Record<number, number>> = {
	0: 1,
	2: 3,
	3: 1,
	4: 2,
	6: 4,
};

export interface Rgba {
	width: number;
	height: number;
	/** `width × height × 4` bytes, row by row. */
	pixels: Uint8Array;
}

/** Undoes the row filters of `height` rows starting at `data[at]`; returns the rows and where they end. */
function unfilter(
	data: Uint8Array,
	start: number,
	widthBytes: number,
	height: number,
	bpp: number,
): { rows: Uint8Array[]; at: number } {
	const rows: Uint8Array[] = [];
	let previous = new Uint8Array(widthBytes);
	let at = start;
	for (let y = 0; y < height; y++) {
		if (at + 1 + widthBytes > data.length)
			throw new BadImage("the pixel data is cut short");
		const kind = data[at] as number;
		const row = data.slice(at + 1, at + 1 + widthBytes);
		at += 1 + widthBytes;
		if (kind === 1) {
			for (let i = bpp; i < widthBytes; i++)
				row[i] = ((row[i] as number) + (row[i - bpp] as number)) & 255;
		} else if (kind === 2) {
			for (let i = 0; i < widthBytes; i++)
				row[i] = ((row[i] as number) + (previous[i] as number)) & 255;
		} else if (kind === 3) {
			for (let i = 0; i < widthBytes; i++) {
				const left = i >= bpp ? (row[i - bpp] as number) : 0;
				row[i] =
					((row[i] as number) + ((left + (previous[i] as number)) >> 1)) & 255;
			}
		} else if (kind === 4) {
			for (let i = 0; i < widthBytes; i++) {
				const a = i >= bpp ? (row[i - bpp] as number) : 0;
				const b = previous[i] as number;
				const c = i >= bpp ? (previous[i - bpp] as number) : 0;
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				row[i] =
					((row[i] as number) + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) &
					255;
			}
		} else if (kind !== 0) {
			throw new BadImage(`unknown row filter ${kind}`);
		}
		rows.push(row);
		previous = row;
	}
	return { rows, at };
}

/** The first `count` samples of a row as numbers (16-bit samples keep all 16 bits). */
function samples(
	row: Uint8Array,
	count: number,
	depth: number,
): ArrayLike<number> {
	if (depth === 8) return row.subarray(0, count);
	const out = new Array<number>(count);
	if (depth === 16) {
		for (let i = 0; i < count; i++)
			out[i] = ((row[2 * i] as number) << 8) | (row[2 * i + 1] as number);
		return out;
	}
	const mask = (1 << depth) - 1;
	for (let i = 0; i < count; i++)
		out[i] =
			((row[(i * depth) >> 3] as number) >> (8 - depth - ((i * depth) & 7))) &
			mask;
	return out;
}

/** Reads a PNG into 8-bit RGBA. CRCs are not checked, as alu's reader does not. */
export function decodePng(data: Uint8Array): Rgba {
	if (data.length < 8 || !SIGNATURE.equals(data.subarray(0, 8)))
		throw new BadImage("not a PNG file");
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	let at = 8;
	let header: number[] | null = null;
	let palette: Uint8Array | null = null;
	let transparency: Uint8Array | null = null;
	const packed: Uint8Array[] = [];
	while (at + 12 <= data.length) {
		const length = view.getUint32(at);
		const kind = Buffer.from(data.subarray(at + 4, at + 8)).toString("latin1");
		const body = data.subarray(at + 8, Math.min(at + 8 + length, data.length));
		at += 12 + length;
		if (kind === "IHDR") {
			if (body.length < 13) throw new BadImage("no header");
			const b = new DataView(body.buffer, body.byteOffset, body.byteLength);
			header = [
				b.getUint32(0),
				b.getUint32(4),
				b.getUint8(8),
				b.getUint8(9),
				b.getUint8(10),
				b.getUint8(11),
				b.getUint8(12),
			];
		} else if (kind === "PLTE") palette = body;
		else if (kind === "tRNS") transparency = body;
		else if (kind === "IDAT") packed.push(body);
		else if (kind === "IEND") break;
	}
	if (header === null) throw new BadImage("no header");
	const [width, height, depth, colour, , , interlace] = header as [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	];
	const channels = CHANNELS[colour];
	if (
		channels === undefined ||
		![1, 2, 4, 8, 16].includes(depth) ||
		width < 1 ||
		height < 1 ||
		width * height > 4096 * 4096
	)
		throw new BadImage(
			`unsupported PNG (${width}x${height}, colour type ${colour}, ${depth} bit)`,
		);
	if (colour === 3 && palette === null) throw new BadImage("no palette");
	let raw: Uint8Array;
	try {
		raw = inflateSync(Buffer.concat(packed));
	} catch (error) {
		throw new BadImage(
			`the pixel data does not decompress: ${(error as Error).message}`,
		);
	}
	const bpp = Math.max(1, Math.floor((channels * depth) / 8));
	const top = (1 << depth) - 1;
	const scale =
		depth === 16
			? (v: number) => v >> 8
			: (v: number) => Math.floor((v * 255) / top);
	// A colour the file declares fully transparent (grey and RGB images only); 16-bit values, compared unscaled.
	let clear: number[] | null = null;
	if (transparency !== null && colour === 0 && transparency.length >= 2)
		clear = [(transparency[0] as number) * 256 + (transparency[1] as number)];
	else if (transparency !== null && colour === 2 && transparency.length >= 6)
		clear = [0, 2, 4].map(
			(o) =>
				(transparency[o] as number) * 256 + (transparency[o + 1] as number),
		);
	const out = new Uint8Array(width * height * 4);
	const pal = palette;
	const trns = transparency;

	const put = (
		row: Uint8Array,
		columns: number,
		y: number,
		xStart: number,
		xStep: number,
	) => {
		const values = samples(row, columns * channels, depth);
		for (let i = 0; i < columns; i++) {
			const o = (y * width + xStart + i * xStep) * 4;
			if (colour === 3) {
				const index = values[i] as number;
				const p = pal as Uint8Array;
				if (index * 3 + 2 >= p.length)
					throw new BadImage(
						"a pixel names a palette entry that does not exist",
					);
				out[o] = p[index * 3] as number;
				out[o + 1] = p[index * 3 + 1] as number;
				out[o + 2] = p[index * 3 + 2] as number;
				out[o + 3] =
					trns !== null && index < trns.length ? (trns[index] as number) : 255;
			} else if (colour === 0) {
				const v = values[i] as number;
				const s = scale(v);
				out[o] = s;
				out[o + 1] = s;
				out[o + 2] = s;
				out[o + 3] = clear !== null && clear[0] === v ? 0 : 255;
			} else if (colour === 4) {
				const s = scale(values[2 * i] as number);
				out[o] = s;
				out[o + 1] = s;
				out[o + 2] = s;
				out[o + 3] = scale(values[2 * i + 1] as number);
			} else if (colour === 2) {
				const r = values[3 * i] as number;
				const g = values[3 * i + 1] as number;
				const b = values[3 * i + 2] as number;
				out[o] = scale(r);
				out[o + 1] = scale(g);
				out[o + 2] = scale(b);
				out[o + 3] =
					clear !== null && clear[0] === r && clear[1] === g && clear[2] === b
						? 0
						: 255;
			} else {
				for (let c = 0; c < 4; c++)
					out[o + c] = scale(values[4 * i + c] as number);
			}
		}
	};

	const rowBytes = (columns: number) =>
		Math.floor((columns * channels * depth + 7) / 8);
	if (interlace === 0) {
		const { rows } = unfilter(raw, 0, rowBytes(width), height, bpp);
		rows.forEach((row, y) => put(row, width, y, 0, 1));
	} else if (interlace === 1) {
		let at2 = 0;
		for (const [x0, y0, dx, dy] of ADAM7) {
			const columns = Math.floor((width - x0 + dx - 1) / dx);
			const lines = Math.floor((height - y0 + dy - 1) / dy);
			if (columns <= 0 || lines <= 0) continue;
			const pass = unfilter(raw, at2, rowBytes(columns), lines, bpp);
			at2 = pass.at;
			pass.rows.forEach((row, n) => put(row, columns, y0 + n * dy, x0, dx));
		}
	} else {
		throw new BadImage(`unknown interlace method ${interlace}`);
	}
	return { width, height, pixels: out };
}

const u32 = (n: number) => {
	const b = Buffer.alloc(4);
	b.writeUInt32BE(n >>> 0);
	return b;
};

/** RGBA as an 8-bit RGBA PNG: no row filters, zlib level 9, as alu's `encode_png` writes it. */
export function encodePng({ width, height, pixels }: Rgba): Buffer {
	const chunk = (type: string, body: Buffer) => {
		const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
		return Buffer.concat([u32(body.length), typed, u32(crc32(typed))]);
	};
	const stride = width * 4;
	const raw = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++)
		raw.set(
			pixels.subarray(y * stride, (y + 1) * stride),
			y * (stride + 1) + 1,
		);
	const ihdr = Buffer.concat([
		u32(width),
		u32(height),
		Buffer.from([8, 6, 0, 0, 0]),
	]);
	return Buffer.concat([
		SIGNATURE,
		chunk("IHDR", ihdr),
		chunk("IDAT", deflateSync(raw, { level: 9 })),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

/**
 * One `size × size` tile out of an image: its top square (the first frame of an animation strip), shrunk by
 * averaging when that is a whole multiple bigger, sampled to the nearest pixel otherwise (alu's `tile_of`).
 * Colours average by opacity, so a clear pixel does not darken its neighbours.
 */
export function tileOf(
	{ width, height, pixels }: Rgba,
	size: number,
): Uint8Array {
	const side = Math.min(width, height);
	const out = new Uint8Array(size * size * 4);
	if (side === size) {
		for (let y = 0; y < size; y++)
			out.set(
				pixels.subarray(y * width * 4, y * width * 4 + size * 4),
				y * size * 4,
			);
		return out;
	}
	if (side % size === 0) {
		const k = side / size;
		for (let ty = 0; ty < size; ty++) {
			for (let tx = 0; tx < size; tx++) {
				let r = 0;
				let g = 0;
				let b = 0;
				let a = 0;
				for (let y = ty * k; y < ty * k + k; y++) {
					let o = (y * width + tx * k) * 4;
					for (let x = 0; x < k; x++) {
						const alpha = pixels[o + 3] as number;
						r += (pixels[o] as number) * alpha;
						g += (pixels[o + 1] as number) * alpha;
						b += (pixels[o + 2] as number) * alpha;
						a += alpha;
						o += 4;
					}
				}
				const o = (ty * size + tx) * 4;
				if (a > 0) {
					const half = Math.floor(a / 2);
					out[o] = Math.floor((r + half) / a);
					out[o + 1] = Math.floor((g + half) / a);
					out[o + 2] = Math.floor((b + half) / a);
				}
				out[o + 3] = Math.floor((a + Math.floor((k * k) / 2)) / (k * k));
			}
		}
		return out;
	}
	for (let ty = 0; ty < size; ty++) {
		for (let tx = 0; tx < size; tx++) {
			const o =
				(Math.floor((ty * side) / size) * width +
					Math.floor((tx * side) / size)) *
				4;
			out.set(pixels.subarray(o, o + 4), (ty * size + tx) * 4);
		}
	}
	return out;
}
