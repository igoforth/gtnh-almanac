import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { encodePng } from "../src/png.ts";
import { writeZip, type ZipEntry } from "../src/zip.ts";

// A tiny synthetic client pack, laid out as GTNH ships it: a Prism instance whose `.minecraft` holds the quest
// book, a guide pack and a mod jar. Everything is generated here, so the bytes are reviewable as code.

export const tempDir = (prefix: string) =>
	mkdtemp(join(tmpdir(), `almanac-static-${prefix}-`));

const ROOT = "GT New Horizons 9.9.9/";
const GAME = `${ROOT}.minecraft/`;

/** A JSON number spelled exactly, so 64-bit quest id halves survive serialisation. */
const n = (digits: string | number) =>
	(JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(
		String(digits),
	);

/** A BetterQuesting list: an object keyed `<position>:<type>`. */
const list = (type: number, items: readonly unknown[]) =>
	Object.fromEntries(items.map((v, i) => [`${i}:${type}`, v]));

const bqItem = (
	id: string,
	damage: number,
	count: number,
	extra: Record<string, unknown> = {},
) => ({
	"Count:3": n(count),
	"Damage:2": n(damage),
	"OreDict:8": "",
	"id:8": id,
	...extra,
});

const props = (p: Record<string, unknown>) => ({
	"properties:10": { "betterquesting:10": p },
});

/** The full-UUID quest: `uuidFromHalves(-8913744069829620558n, 1234567890123456789n)`. */
export const FULL_UUID = "844c04fe-db0f-8cb2-1122-10f47de98115";

/** Quest 0 (legacy id 0): a retrieval task with an ore name and typed NBT, an xp reward. */
const quest0 = {
	"questIDHigh:4": n(0),
	"questIDLow:4": n(0),
	"preRequisites:9": {},
	...props({
		"name:8": "§9§lYour First Night",
		"desc:8": "Hello!\n\n\n\nGet [note]food[/note].   ",
		"isMain:1": n(1),
		"questLogic:8": "AND",
		"taskLogic:8": "OR",
		"visibility:8": "NORMAL",
		"repeatTime:3": n(-1),
		"autoClaim:1": n(0),
		"icon:10": bqItem("minecraft:bed", 0, 1),
	}),
	"tasks:9": list(10, [
		{
			"taskID:8": "bq_standard:retrieval",
			"index:3": n(0),
			"consume:1": n(1),
			"ignoreNBT:1": n(0),
			"requireOnlyOneItem:1": n(1),
			"requiredItems:9": list(10, [
				bqItem("minecraft:log", 32767, 4, { "OreDict:8": "logWood" }),
				bqItem("minecraft:enchanted_book", 0, 0, {
					"tag:10": {
						"StoredEnchantments:9": list(10, [
							{ "id:2": n(16), "lvl:2": n(5) },
						]),
						"Seed:4": n("-9223372036854775808"),
						"Scale:5": n("0.1"),
					},
				}),
			]),
		},
	]),
	"rewards:9": list(10, [
		{
			"rewardID:8": "bq_standard:xp",
			"index:3": n(0),
			"amount:3": n(5),
			"isLevels:1": n(1),
		},
	]),
};

/** Quest 1bc: after quest 0; a location task, a choice reward, text with codes, an image and a quest link. */
const quest1 = {
	"questIDHigh:4": n(0),
	"questIDLow:4": n(0x1bc),
	"preRequisites:9": list(10, [
		{ "questIDHigh:4": n(0), "questIDLow:4": n(0) },
	]),
	...props({
		"name:8": "  The   §aNether ",
		"desc:8":
			"Go there.[img]x.png[/img] After [questlink]AAAAAAAAAAAAAAAAAAAAAA[/questlink], see [questlink]zzzz[/questlink].",
		"isMain:1": n(0),
		"visibility:8": "SECRET",
		"repeatTime:3": n(-1),
		"autoClaim:1": n(1),
		"icon:10": bqItem("minecraft:netherrack", 0, 1),
	}),
	"tasks:9": list(10, [
		{
			"taskID:8": "bq_standard:location",
			"index:3": n(0),
			"name:8": "§cNether",
			"dimension:3": n(-1),
			"posX:3": n(10),
			"posY:3": n(64),
			"posZ:3": n(-20),
			"range:3": n(-1),
			"biome:3": n(-1),
			"structure:8": "",
			"invert:1": n(0),
		},
	]),
	"rewards:9": list(10, [
		{
			"rewardID:8": "bq_standard:choice",
			"index:3": n(0),
			"choices:9": list(10, [
				bqItem("minecraft:diamond", 0, 2),
				bqItem("minecraft:emerald", 0, 3),
			]),
		},
	]),
};

/** The full-UUID quest: after 1bc and a quest the book lacks; hunt and fluid tasks, a questcompletion reward. */
const quest2 = {
	"questIDHigh:4": n("-8913744069829620558"),
	"questIDLow:4": n("1234567890123456789"),
	"preRequisites:9": list(10, [
		{ "questIDHigh:4": n(0), "questIDLow:4": n(0x1bc) },
		{ "questIDHigh:4": n(0), "questIDLow:4": n(0x999) },
	]),
	...props({
		"name:8": "Hunter",
		"desc:8": "",
		"isMain:1": n(0),
		"repeatTime:3": n(24000),
		"autoClaim:1": n(0),
	}),
	"tasks:9": list(10, [
		{
			"taskID:8": "bq_standard:hunt",
			"index:3": n(0),
			"target:8": "Zombie",
			"required:3": n(0),
			"range:3": n(8),
			"ignoreNBT:1": n(1),
		},
		{
			"taskID:8": "bq_standard:fluid",
			"index:3": n(1),
			"consume:1": n(0),
			"requiredFluids:9": list(10, [
				{ "FluidName:8": "water", "Amount:3": n(1000) },
			]),
		},
	]),
	"rewards:9": list(10, [
		{
			"rewardID:8": "bq_standard:questcompletion",
			"index:3": n(0),
			"questID:8": "AAAAAAAAAAAAAAAAAAAAAA",
		},
	]),
};

const QUESTS = [quest0, quest1, quest2];

const lineDoc = (low: number, name: string, order: number) => ({
	"questLineIDHigh:4": n(0),
	"questLineIDLow:4": n(low),
	"order:3": n(order),
	...props({
		"name:8": name,
		"desc:8": `About ${name}.`,
		"visibility:8": "NORMAL",
		"icon:10": bqItem("minecraft:book", 0, 1),
	}),
});
const member = (high: string, low: string, x: number, y: number) => ({
	"questIDHigh:4": n(high),
	"questIDLow:4": n(low),
	"sizeX:3": n(24),
	"sizeY:3": n(24),
	"x:3": n(x),
	"y:3": n(y),
});
/** Chapter 1 ("Tier 0", order 1) holds quests 0 and 1bc; chapter 2 ("Nether", order 0) holds 1bc and the UUID quest. */
const LINES = [
	{
		doc: lineDoc(1, "Tier 0", 1),
		members: [member("0", String(0x1bc), 0, 0), member("0", "0", 40, 0)],
	},
	{
		doc: lineDoc(2, "Nether", 0),
		members: [
			member("-8913744069829620558", "1234567890123456789", 0, 30),
			member("0", String(0x1bc), 0, 0),
		],
	},
];

/** BetterQuesting's single-file database (2.9.3's layout). */
export function singleFileQuests(): ZipEntry[] {
	const doc = {
		"format:8": "3.1.0",
		"questDatabase:9": list(10, QUESTS),
		"questLines:9": list(
			10,
			LINES.map((l) => ({ ...l.doc, "quests:9": list(10, l.members) })),
		),
		"questSettings:10": { "betterquesting:10": { "pack_version:3": n(1) } },
	};
	return [
		{
			name: `${GAME}config/betterquesting/DefaultQuests.json.gz`,
			data: gzipSync(JSON.stringify(doc, null, 2)),
		},
	];
}

/** The same book in the directory layout alu read from 2.9.0, chapters ordered by QuestLinesOrder.txt. */
export function directoryQuests(): ZipEntry[] {
	const base = `${GAME}config/betterquesting/DefaultQuests/`;
	const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2));
	const strip = ({ "order:3": _order, ...rest }: Record<string, unknown>) =>
		rest;
	return [
		{ name: `${base}QuestSettings.json`, data: json({}) },
		...QUESTS.map((q, i) => ({
			name: `${base}Quests/Chapter/Quest${i}.json`,
			data: json(q),
		})),
		...LINES.flatMap((l, i) => [
			{
				name: `${base}QuestLines/Line${i}/QuestLine.json`,
				data: json(strip(l.doc)),
			},
			...l.members.map((m, j) => ({
				name: `${base}QuestLines/Line${i}/Entry${j}.json`,
				data: json(m),
			})),
		]),
		// Chapter 2 first, as its `order` says in the single file.
		{
			name: `${base}QuestLinesOrder.txt`,
			data: Buffer.from(
				"AAAAAAAAAAAAAAAAAAAAAg: Nether\nAAAAAAAAAAAAAAAAAAAAAQ: Tier 0\n",
			),
		},
	];
}

/** A solid RGBA image. */
const solid = (width: number, height: number, rgba: readonly number[]) => {
	const pixels = new Uint8Array(width * height * 4);
	for (let i = 0; i < width * height; i++) pixels.set(rgba, i * 4);
	return { width, height, pixels };
};

/** A strip of `frames` square frames, frame f filled with grey level 10·(f+1). */
const strip = (side: number, frames: number) => {
	const image = solid(side, side * frames, [0, 0, 0, 255]);
	for (let f = 0; f < frames; f++)
		for (let i = 0; i < side * side; i++)
			image.pixels.set(
				[10 * (f + 1), 10 * (f + 1), 10 * (f + 1), 255],
				(f * side * side + i) * 4,
			);
	return image;
};

/** The guide pack: two English pages, one child of the other, plus an image that is not taken. */
export function guidePack(): Buffer {
	const page = (front: string, body: string) =>
		Buffer.from(`---\n${front}\n---\n${body}`);
	return writeZip([
		{
			name: "pack.mcmeta",
			data: Buffer.from(
				JSON.stringify({
					pack: { pack_format: 1 },
					gtnh_resource_pack_updater: { pack_version: "0.1.0" },
				}),
			),
		},
		{
			name: "assets/gregtech/guidenh/_en_us/index.md",
			data: page(
				"navigation:\n  title: GregTech\n  position: 010\nitem_ids:\n  - gregtech:gt.blockmachines:1002",
				'\n# Heading\n\nBody <ItemLink id="x"/>\n\n',
			),
			deflate: true,
		},
		{
			name: "assets/gregtech/guidenh/_en_us/machines/ebf.md",
			data: page(
				"navigation:\n  parent: ../index.md\n  icon: gregtech:gt.blockmachines:1000\nitem_ids:\n  - gregtech:gt.metaitem.01 516,517,520-536\nquest_ids:\n  - AAAAAAAAAAAAAAAAAAAAAA==\ncategories: multiblocks\nauthor: Someone\ndate: 2026-05-27",
				"# Electric Blast Furnace\n\nHot.\n",
			),
		},
		{
			name: "assets/gregtech/guidenh/_en_us/machines/ebf.png",
			data: Buffer.from("png"),
		},
	]);
}

/** A mod jar with two block textures: a 32 px square and an animated 16 px strip of 2 frames (domain `TestMod`). */
export function modJar(): Buffer {
	return writeZip([
		{
			name: "assets/testmod/textures/blocks/plain.png",
			data: encodePng(solid(32, 32, [200, 100, 50, 255])),
		},
		{
			name: "assets/TestMod/textures/blocks/anim.png",
			data: encodePng(strip(16, 2)),
			deflate: true,
		},
		// Minecraft reads .mcmeta leniently; a trailing comma is common in mod jars.
		{
			name: "assets/TestMod/textures/blocks/anim.png.mcmeta",
			data: Buffer.from(
				'{"animation": {"frametime": 2, "frames": [0, 1, 1,]}}',
			),
		},
	]);
}

/** A stand-in vanilla client jar with one 8 px block texture. */
export function vanillaJar(): Buffer {
	return writeZip([
		{
			name: "assets/minecraft/textures/blocks/stone.png",
			data: encodePng(solid(8, 8, [120, 120, 120, 255])),
		},
	]);
}

const sha1 = (b: Buffer) => createHash("sha1").update(b).digest("hex");

/** The instance files that name the vanilla jar. */
function instance(jar: Buffer): ZipEntry[] {
	return [
		{
			name: `${ROOT}mmc-pack.json`,
			data: Buffer.from(
				JSON.stringify({
					components: [{ uid: "net.minecraft", version: "1.7.10" }],
				}),
			),
		},
		{
			name: `${ROOT}patches/net.minecraft.json`,
			data: Buffer.from(
				JSON.stringify({
					mainJar: {
						name: "com.mojang:minecraft:1.7.10:client",
						downloads: {
							artifact: {
								sha1: sha1(jar),
								size: jar.length,
								url: "https://example.invalid/client.jar",
							},
						},
					},
				}),
			),
		},
	];
}

export interface Pack {
	zip: string;
	jar: string;
}

/** Writes the client pack zip and the vanilla jar to a temp directory. `quests` picks the quest book layout. */
export async function writePack(
	options: { quests?: "single" | "directory" | "none"; guide?: boolean } = {},
): Promise<Pack> {
	const dir = await tempDir("pack");
	const jar = vanillaJar();
	const quests = options.quests ?? "single";
	const entries: ZipEntry[] = [
		...instance(jar),
		...(quests === "single"
			? singleFileQuests()
			: quests === "directory"
				? directoryQuests()
				: []),
		...(options.guide === false
			? []
			: [
					{ name: `${GAME}config/guidenh/DefaultGuide.zip`, data: guidePack() },
				]),
		{ name: `${GAME}mods/testmod-1.0.jar`, data: modJar(), deflate: true },
	];
	const paths = {
		zip: join(dir, "client.zip"),
		jar: join(dir, "minecraft-1.7.10-client.jar"),
	};
	await writeFile(paths.zip, writeZip(entries));
	await writeFile(paths.jar, jar);
	return paths;
}
