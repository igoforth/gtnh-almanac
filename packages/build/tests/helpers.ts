import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";

export const FIXTURE_RAW = join(import.meta.dirname, "fixtures", "raw");

export const tempDir = (prefix: string) =>
	mkdtemp(join(tmpdir(), `almanac-${prefix}-`));

/** A seeded permutation (mulberry32), so a failing shuffle reproduces. */
export function shuffle<T>(items: readonly T[], seed: number): T[] {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(next() * (i + 1));
		[out[i], out[j]] = [out[j] as T, out[i] as T];
	}
	return out;
}

/**
 * A copy of the fixture raw dir with the lines of each `<side>/<file>.jsonl` rewritten by `edit`. The chapters of
 * `static/questlines.json` count as its lines, one JSON text each.
 */
export async function copyFixture(
	edit: (file: string, lines: string[]) => string[],
): Promise<string> {
	const dir = await tempDir("raw");
	await cp(FIXTURE_RAW, dir, { recursive: true });
	for (const side of ["server", "client", "static"]) {
		for (const name of await readdir(join(dir, side))) {
			const path = join(dir, side, name);
			if (name === "questlines.json") {
				const { lines } = JSON.parse(await readFile(path, "utf8")) as {
					lines: unknown[];
				};
				const edited = edit(
					`${side}/${name}`,
					lines.map((l) => JSON.stringify(l)),
				);
				await writeFile(
					path,
					`${JSON.stringify({ lines: edited.map((l) => JSON.parse(l)) })}\n`,
				);
				continue;
			}
			if (!name.endsWith(".jsonl")) continue;
			const lines = (await readFile(path, "utf8"))
				.split("\n")
				.filter((l) => l !== "");
			await writeFile(path, `${edit(`${side}/${name}`, lines).join("\n")}\n`);
		}
	}
	return dir;
}

const u32 = (n: number) => {
	const b = Buffer.alloc(4);
	b.writeUInt32BE(n >>> 0);
	return b;
};

/** zlib data in one stored (uncompressed) block, so the bytes never depend on the zlib version. */
function storedZlib(data: Buffer): Buffer {
	let a = 1;
	let b = 0;
	for (const byte of data) {
		a = (a + byte) % 65521;
		b = (b + a) % 65521;
	}
	const block = Buffer.alloc(5);
	block[0] = 1;
	block.writeUInt16LE(data.length, 1);
	block.writeUInt16LE(~data.length & 0xffff, 3);
	return Buffer.concat([
		Buffer.from([0x78, 0x01]),
		block,
		data,
		u32((b << 16) | a),
	]);
}

/** A solid-colour RGBA PNG of `width × height`, byte-for-byte reproducible. */
export function solidPng(
	width: number,
	height: number,
	rgba: readonly [number, number, number, number],
): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
		return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
	};
	const ihdr = Buffer.concat([
		u32(width),
		u32(height),
		Buffer.from([8, 6, 0, 0, 0]),
	]);
	const row = Buffer.concat([
		Buffer.from([0]),
		...Array.from({ length: width }, () => Buffer.from(rgba)),
	]);
	const pixels = Buffer.concat(Array.from({ length: height }, () => row));
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", ihdr),
		chunk("IDAT", storedZlib(pixels)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

export const sha256 = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");

/** A zip of STORED entries, in the order given, with fixed timestamps: what the exporter writes as `icons.zip`. */
export function storedZip(
	entries: readonly (readonly [string, Buffer])[],
): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const [name, data] of entries) {
		const fileName = Buffer.from(name, "utf8");
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(10, 4);
		local.writeUInt16LE(0x21, 12); // 1980-01-01
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(fileName.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(10, 6);
		central.writeUInt16LE(0x21, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(fileName.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, fileName, data);
		centrals.push(central, fileName);
		offset += local.length + fileName.length + data.length;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
}

/** The fixture's three icon images: 2×2 red, 2×2 half-transparent green, 4×2 blue. */
export const FIXTURE_PNGS = [
	solidPng(2, 2, [255, 0, 0, 255]),
	solidPng(2, 2, [0, 255, 0, 128]),
	solidPng(4, 2, [0, 0, 255, 255]),
] as const;

/** The fixture's `client/icons.zip`: each PNG under `<sha256>.png`, in that order. */
export const fixtureIconsZip = (pngs: readonly Buffer[] = FIXTURE_PNGS) =>
	storedZip(pngs.map((p) => [`${sha256(p)}.png`, p] as const));

/** The static fixture's block texture tiles: 16 px oak planks and sand, a 2-frame strip for an animated marble. */
export const FIXTURE_TEXTURE_PNGS = {
	planks: solidPng(16, 16, [160, 130, 80, 255]),
	sand: solidPng(16, 16, [220, 210, 160, 255]),
	marble: solidPng(16, 32, [230, 230, 230, 255]),
} as const;

/** The fixture's `static/textures.zip`: each tile under `<sha256>.png`, sorted by name as the static stage writes it. */
export const fixtureTexturesZip = () =>
	storedZip(
		Object.values(FIXTURE_TEXTURE_PNGS)
			.map((p) => [`${sha256(p)}.png`, p] as const)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	);
