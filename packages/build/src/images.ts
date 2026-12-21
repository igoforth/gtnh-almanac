import { createHash } from "node:crypto";
import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	compareStrings,
	FLUID_DISPLAY_REGISTRIES,
	IMAGES_DDL,
	type raw,
	subjectRef,
} from "@gtnh-almanac/schema";
import yauzl from "yauzl";
import type { z } from "zod";
import { type ContentHashes, contentHashes } from "./dump.ts";
import type { Findings } from "./findings.ts";
import type { Model } from "./model.ts";

export type IconKind = "item" | "stack" | "fluid";
export type GapReason = z.infer<typeof raw.IconGap>;

export interface Png {
	png: Buffer;
	width: number;
	height: number;
}

/** What `images.sqlite` holds (DESIGN §5.4), keyed by text. */
export interface ImageSet {
	/** sha256 → PNG; only images an icon uses. */
	images: Map<string, Png>;
	/** Subject ref → icon. */
	icons: Map<string, { kind: IconKind; key: string; image: string }>;
	/** Subject ref → why it has no icon; never a subject that has one. */
	gaps: Map<string, { kind: IconKind; key: string; reason: GapReason }>;
	/** Texture name → its tile strip and frame count (DESIGN §5.4). */
	textures: Map<string, { image: string; frames: number }>;
}

const PNG_SIGNATURE = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/** Width and height from a PNG's IHDR chunk; `null` when the bytes are not a PNG. */
export function pngSize(png: Buffer): { width: number; height: number } | null {
	if (
		png.length < 24 ||
		!png.subarray(0, 8).equals(PNG_SIGNATURE) ||
		png.toString("latin1", 12, 16) !== "IHDR"
	)
		return null;
	const width = png.readUInt32BE(16);
	const height = png.readUInt32BE(20);
	return width > 0 && height > 0 ? { width, height } : null;
}

/** Every entry of a zip as bytes, by name. STORED and DEFLATED entries both read. */
export async function readZip(path: string): Promise<Map<string, Buffer>> {
	const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
		yauzl.open(
			path,
			{ lazyEntries: true, validateEntrySizes: true },
			(error, file) => (error ? reject(error) : resolve(file)),
		),
	);
	const entries = new Map<string, Buffer>();
	await new Promise<void>((resolve, reject) => {
		zip.on("error", reject);
		zip.on("end", resolve);
		zip.on("entry", (entry: yauzl.Entry) => {
			if (entry.fileName.endsWith("/")) {
				zip.readEntry();
				return;
			}
			zip.openReadStream(entry, (error, stream) => {
				if (error) return reject(error);
				const chunks: Buffer[] = [];
				stream.on("data", (c: Buffer) => chunks.push(c));
				stream.on("error", reject);
				stream.on("end", () => {
					entries.set(entry.fileName, Buffer.concat(chunks));
					zip.readEntry();
				});
			});
		});
		zip.readEntry();
	});
	zip.close();
	return entries;
}

const PNG_ENTRY = /^([0-9a-f]{64})\.png$/;

/**
 * A raw zip of `<sha256>.png` entries (DESIGN §7): the client's `icons.zip`, the static stage's `textures.zip`.
 * An entry counts only when its bytes hash to its name and hold a PNG header; the others are noted and
 * unusable, and so is a file that is not a zip.
 */
async function readPngs(
	dir: string,
	findings: Findings,
	file = "icons.zip",
): Promise<Map<string, Png>> {
	const path = join(dir, file);
	const pngs = new Map<string, Png>();
	const exists = await access(path).then(
		() => true,
		() => false,
	);
	if (!exists) return pngs;
	let entries: Map<string, Buffer>;
	try {
		entries = await readZip(path);
	} catch (error) {
		// Every icon that names a PNG is then rejected, so the build fails G2 instead of the stage crashing.
		findings.note(
			`${file}: unreadable as a zip (${error instanceof Error ? error.message : String(error)})`,
		);
		return pngs;
	}
	let misnamed = 0;
	let damaged = 0;
	for (const [name, bytes] of entries) {
		const sha = PNG_ENTRY.exec(name)?.[1];
		if (sha === undefined) {
			misnamed++;
			continue;
		}
		const size = pngSize(bytes);
		if (
			size === null ||
			createHash("sha256").update(bytes).digest("hex") !== sha
		) {
			damaged++;
			continue;
		}
		pngs.set(sha, { png: bytes, ...size });
	}
	if (misnamed > 0)
		findings.note(
			`${file}: ${misnamed} entries not named <sha256>.png left out`,
		);
	if (damaged > 0)
		findings.note(
			`${file}: ${damaged} entries whose bytes are not a PNG or do not match their sha256`,
		);
	return pngs;
}

type IconSource = "icons" | "fluid-icons";

/**
 * Icons and gaps from the client's `icons` and `fluid-icons` records and `icons.zip` (DESIGN §5.4). A record
 * resolves to its subject without adding anything to `data.sqlite`. Several records for one subject keep the
 * smallest image, or, with no image, the smallest gap reason, so record order cannot change the result. A
 * record whose PNG is missing or damaged is rejected (gate G2).
 */
export async function collectImages(
	model: Model,
	clientDir: string | null,
	icons: readonly raw.RawRecord<"icons">[],
	fluidIcons: readonly raw.RawRecord<"fluid-icons">[],
	findings: Findings,
): Promise<ImageSet> {
	const set: ImageSet = {
		images: new Map(),
		icons: new Map(),
		gaps: new Map(),
		textures: new Map(),
	};
	if (clientDir === null) return set;
	const pngs = await readPngs(clientDir, findings);
	const used = new Set<string>();

	const take = (
		source: IconSource,
		kind: IconKind,
		key: string,
		record: { png: string } | { gap: GapReason },
	) => {
		const ref = subjectRef(kind, key);
		if ("png" in record) {
			if (!pngs.has(record.png)) {
				findings.reject(
					`client/${source}`,
					`${source}: ${ref} names ${record.png}.png, which icons.zip lacks or holds damaged`,
				);
				return;
			}
			const existing = set.icons.get(ref);
			if (existing === undefined || record.png < existing.image)
				set.icons.set(ref, { kind, key, image: record.png });
			set.gaps.delete(ref);
			return;
		}
		if (set.icons.has(ref)) return;
		const existing = set.gaps.get(ref);
		if (
			existing === undefined ||
			compareStrings(record.gap, existing.reason) < 0
		)
			set.gaps.set(ref, { kind, key, reason: record.gap });
	};

	let display = 0;
	let unidentified = 0;
	for (const r of icons) {
		if (FLUID_DISPLAY_REGISTRIES.has(r.item.r)) {
			display++;
			continue;
		}
		const subject = model.identify(r.item);
		if (subject === null) {
			unidentified++;
			continue;
		}
		take("icons", subject.kind, subject.key, r);
	}
	for (const r of fluidIcons) take("fluid-icons", "fluid", r.fluid, r);
	if (display > 0)
		findings.note(`icons: ${display} fluid display entries left out`);
	if (unidentified > 0)
		findings.note(
			`icons: ${unidentified} renders of a wildcard meta or of NBT that is not identity left out`,
		);

	for (const icon of set.icons.values()) used.add(icon.image);
	for (const sha of [...used].sort(compareStrings))
		set.images.set(sha, pngs.get(sha) as Png);
	const unused = [...pngs.keys()].filter((sha) => !used.has(sha)).length;
	if (unused > 0)
		findings.note(`icons.zip: ${unused} images no icon uses left out`);
	return set;
}

/**
 * Block textures (DESIGN §5.4) from the static stage's `textures` records and `textures.zip`, added to `set`:
 * every texture by `<domain>:<path>`, plus each texture name of `blocks` that matches a texture only
 * case-insensitively (alu finds those too), under the name as `blocks` writes it. A record whose PNG is missing
 * or damaged is rejected (gate G2); a texture that did not decode is counted.
 */
export async function collectTextures(
	set: ImageSet,
	model: Model,
	staticDir: string,
	records: readonly raw.RawStaticRecord<"textures">[],
	findings: Findings,
): Promise<void> {
	const pngs = await readPngs(staticDir, findings, "textures.zip");
	let undecodable = 0;
	const used = new Set<string>();
	for (const r of records) {
		if ("error" in r) {
			undecodable++;
			continue;
		}
		if (!pngs.has(r.png)) {
			findings.reject(
				"static/textures",
				`textures: ${r.texture} names ${r.png}.png, which textures.zip lacks or holds damaged`,
			);
			continue;
		}
		const existing = set.textures.get(r.texture);
		if (existing === undefined || r.png < existing.image)
			set.textures.set(r.texture, { image: r.png, frames: r.frames });
	}
	const byLower = new Map<string, string>();
	for (const name of [...set.textures.keys()].sort(compareStrings)) {
		const lower = name.toLowerCase();
		if (!byLower.has(lower)) byLower.set(lower, name);
	}
	let aliases = 0;
	let missing = 0;
	const named = new Set<string>();
	for (const b of model.blocks.values()) {
		named.add(b.texture);
		if (b.textureTop !== null) named.add(b.textureTop);
	}
	for (const name of [...named].sort(compareStrings)) {
		if (set.textures.has(name)) continue;
		const colon = name.indexOf(":");
		const full = colon < 0 ? `minecraft:${name}` : name;
		const target = set.textures.has(full)
			? full
			: byLower.get(full.toLowerCase());
		if (target === undefined) {
			missing++;
			continue;
		}
		set.textures.set(
			name,
			set.textures.get(target) as { image: string; frames: number },
		);
		aliases++;
	}
	for (const t of set.textures.values()) used.add(t.image);
	for (const sha of [...used].sort(compareStrings))
		if (!set.images.has(sha)) set.images.set(sha, pngs.get(sha) as Png);
	if (undecodable > 0)
		findings.note(
			`textures: ${undecodable} textures the static stage could not decode`,
		);
	if (aliases > 0)
		findings.note(
			`textures: ${aliases} block texture names found under another spelling`,
		);
	if (missing > 0)
		findings.note(`textures: ${missing} block texture names that no jar has`);
}

const byKey = <T>(map: ReadonlyMap<string, T>) =>
	[...map].sort(([a], [b]) => compareStrings(a, b));

export interface ImagesWritten {
	hashes: ContentHashes;
	integrity: string[];
}

/**
 * Writes `images.sqlite` the way `data.sqlite` is written: in memory, rows in key order, then `VACUUM INTO`.
 * `dataset` gets `content_hash` added, the hash over icons, gaps, block textures and image sha256s (§5.7).
 */
export async function writeImages(
	set: ImageSet,
	dataset: ReadonlyMap<string, string>,
	outPath: string,
): Promise<ImagesWritten> {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = OFF;");
	db.exec(IMAGES_DDL);
	db.exec("BEGIN");
	const image = db.prepare("INSERT INTO images VALUES (?, ?, ?, ?)");
	for (const [sha, p] of byKey(set.images))
		image.run(sha, p.png, p.width, p.height);
	const icon = db.prepare("INSERT INTO icons VALUES (?, ?, ?)");
	for (const [, i] of byKey(set.icons)) icon.run(i.kind, i.key, i.image);
	const gap = db.prepare("INSERT INTO icon_gaps VALUES (?, ?, ?)");
	for (const [, g] of byKey(set.gaps)) gap.run(g.kind, g.key, g.reason);
	const texture = db.prepare("INSERT INTO block_textures VALUES (?, ?, ?)");
	for (const [name, t] of byKey(set.textures))
		texture.run(name, t.image, t.frames);
	db.exec("COMMIT");

	const hashes = contentHashes(db);
	const row = db.prepare("INSERT INTO dataset VALUES (?, ?)");
	for (const [key, value] of byKey(
		new Map([...dataset, ["content_hash", hashes.total]]),
	))
		row.run(key, value);
	const integrity = [
		...db
			.prepare("PRAGMA foreign_key_check")
			.all()
			.map((r) => `foreign key: ${JSON.stringify({ ...r })}`),
		...db
			.prepare("PRAGMA integrity_check")
			.all()
			.map((r) => String(Object.values(r)[0]))
			.filter((v) => v !== "ok"),
	];
	await rm(outPath, { force: true });
	db.prepare("VACUUM INTO ?").run(outPath);
	db.close();
	return { hashes, integrity };
}
