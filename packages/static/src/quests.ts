import { gunzipSync } from "node:zlib";
import {
	compareStrings,
	type raw,
	uuidFromHalves,
	uuidFromLangKey,
} from "@gtnh-almanac/schema";
import {
	Compound,
	intOf,
	isObject,
	nbtCompound,
	parseBq,
	type Tag,
} from "./bq.ts";
import type { Zip } from "./zip.ts";

// The quest book (BetterQuesting), ported from alu's `make-packdata.py quests`. Two layouts exist:
// - a directory `config/betterquesting/DefaultQuests/` with one file per quest and per chapter entry, plus
//   `QuestLinesOrder.txt` (alu read it from 2.9.0);
// - one file `config/betterquesting/DefaultQuests.json.gz` (or `.json`) holding `questDatabase` and `questLines`,
//   each chapter with its `order` (2.9.3).
// The records keep facts as written; the builder cleans the text and orders each chapter.

const DIR = "config/betterquesting/DefaultQuests/";
const SETTINGS = `${DIR}QuestSettings.json`;
const SINGLE = [
	"config/betterquesting/DefaultQuests.json.gz",
	"config/betterquesting/DefaultQuests.json",
];

export interface QuestBook {
	quests: raw.QuestRecord[];
	lines: raw.QuestLineRecord[];
	notes: string[];
	/** Something was left out (an unreadable file, a repeated id): the collector is `partial`. */
	partial: boolean;
}

class Counter {
	private readonly counts = new Map<string, number>();
	add(what: string, n = 1) {
		this.counts.set(what, (this.counts.get(what) ?? 0) + n);
	}
	get any() {
		return this.counts.size > 0;
	}
	notes(): string[] {
		return [...this.counts].map(([what, n]) => `${n} ${what}`);
	}
}

/** An item of the quest book, or `undefined` for one without a registry name (alu keeps those as `{count}`). */
function item(tag: Compound, skipped: Counter): raw.QuestItem | undefined {
	const r = tag.string("id");
	if (r === undefined || r === "") {
		skipped.add("items without an id left out");
		return undefined;
	}
	const out: raw.QuestItem = { r, n: tag.int("Count") ?? 1 };
	const m = tag.int("Damage");
	if (m !== undefined) out.m = m;
	const ore = tag.string("OreDict");
	if (ore !== undefined && ore !== "") out.ore = ore;
	const nbt = tag.value("tag");
	if (isObject(nbt) && Object.keys(nbt).length > 0) {
		try {
			out.nbt = nbtCompound(nbt);
		} catch (error) {
			skipped.add(
				`item NBT not readable as typed NBT left out (${(error as Error).message})`,
			);
		}
	}
	return out;
}

function items(tags: Tag[], skipped: Counter): raw.QuestItem[] {
	return tags.flatMap((t) => {
		const c = Compound.of(t.value);
		const i = c === undefined ? undefined : item(c, skipped);
		return i === undefined ? [] : [i];
	});
}

function task(t: Compound, skipped: Counter): raw.QuestTask {
	const wanted = items(t.list("requiredItems"), skipped);
	const out: raw.QuestTask = {
		type: t.truthy("taskID")
			? String(t.string("taskID") ?? "unknown")
			: "unknown",
		items: wanted,
		anyOne: t.truthy("requireOnlyOneItem"),
		ignoreNbt: t.truthy("ignoreNBT"),
		fluids: [],
	};
	if (t.has("consume")) out.consume = t.truthy("consume");
	for (const f of t.list("requiredFluids")) {
		const fluid = Compound.of(f.value);
		const name = fluid?.string("FluidName");
		if (fluid === undefined || name === undefined || name === "") continue;
		const amount = fluid.int("Amount");
		if (amount === undefined || amount < 0) {
			skipped.add("fluids without an amount left out");
			continue;
		}
		out.fluids.push({ f: name, l: amount });
	}
	if (t.has("allowCraft") || t.has("allowSmelt") || t.has("allowAnvil"))
		out.allow = {
			craft: t.truthy("allowCraft"),
			smelt: t.truthy("allowSmelt"),
			anvil: t.truthy("allowAnvil"),
		};
	const target = t.string("target");
	if (target !== undefined && target !== "") {
		out.target = target;
		const count = intOf(
			t.has("required") ? t.value("required") : t.value("amount"),
		);
		if (count !== undefined) out.count = count;
		const range = t.int("range");
		if (range !== undefined) out.range = range;
	}
	if (t.has("posX") && t.has("posZ")) {
		const place: raw.QuestTask["location"] = {
			name: t.string("name") ?? "",
			x: t.int("posX") ?? 0,
			y: t.int("posY") ?? 0,
			z: t.int("posZ") ?? 0,
			structure: t.string("structure") ?? "",
			invert: t.truthy("invert"),
		};
		const dim = t.int("dimension");
		if (dim !== undefined) place.dim = dim;
		const range = t.int("range");
		if (range !== undefined) place.range = range;
		const biome = t.int("biome");
		if (biome !== undefined) place.biome = biome;
		out.location = place;
	}
	return out;
}

function reward(r: Compound, skipped: Counter): raw.QuestReward {
	const given = items(r.list("rewards"), skipped);
	const out: raw.QuestReward = {
		type: r.truthy("rewardID")
			? String(r.string("rewardID") ?? "unknown")
			: "unknown",
		items: given.length > 0 ? given : items(r.list("choices"), skipped),
		levels: r.truthy("isLevels"),
	};
	const target = r.string("questID");
	if (target !== undefined) {
		const uuid = uuidFromLangKey(target);
		if (uuid === null) skipped.add("questcompletion rewards naming no UUID");
		else out.quest = uuid;
	}
	const amount = r.int("amount");
	if (amount !== undefined) out.amount = amount;
	return out;
}

const uuidOf = (c: Compound, high: string, low: string) =>
	uuidFromHalves(c.long(high), c.long(low));

const props = (doc: Compound) =>
	doc.compound("properties")?.compound("betterquesting") ?? new Compound({});

function quest(
	doc: Compound,
	position: number,
	skipped: Counter,
): raw.QuestRecord {
	const p = props(doc);
	const out: raw.QuestRecord = {
		uuid: uuidOf(doc, "questIDHigh", "questIDLow"),
		position,
		name: p.string("name") ?? "",
		desc: p.string("desc") ?? "",
		main: p.truthy("isMain"),
		autoClaim: p.truthy("autoClaim"),
		pre: [],
		tasks: [],
		rewards: [],
	};
	const visibility = p.string("visibility");
	if (visibility !== undefined) out.visibility = visibility;
	const logic = p.string("questLogic");
	if (logic !== undefined) out.logic = logic;
	const taskLogic = p.string("taskLogic");
	if (taskLogic !== undefined) out.taskLogic = taskLogic;
	const repeat = p.int("repeatTime");
	if (repeat !== undefined) out.repeat = repeat;
	const icon = p.compound("icon");
	const iconItem = icon === undefined ? undefined : item(icon, skipped);
	if (iconItem !== undefined) out.icon = iconItem;
	for (const t of doc.list("preRequisites")) {
		const c = Compound.of(t.value);
		if (c === undefined)
			skipped.add("prerequisites that are not a quest reference left out");
		else out.pre.push(uuidOf(c, "questIDHigh", "questIDLow"));
	}
	for (const t of doc.list("tasks")) {
		const c = Compound.of(t.value);
		if (c !== undefined) out.tasks.push(task(c, skipped));
	}
	for (const r of doc.list("rewards")) {
		const c = Compound.of(r.value);
		if (c !== undefined) out.rewards.push(reward(c, skipped));
	}
	return out;
}

function line(
	doc: Compound,
	order: number,
	members: { uuid: string; x: number; y: number }[],
	skipped: Counter,
): raw.QuestLineRecord {
	const p = props(doc);
	const out: raw.QuestLineRecord = {
		uuid: uuidOf(doc, "questLineIDHigh", "questLineIDLow"),
		order,
		name: p.string("name") ?? "",
		desc: p.string("desc") ?? "",
		quests: members,
	};
	const visibility = p.string("visibility");
	if (visibility !== undefined) out.visibility = visibility;
	const icon = p.compound("icon");
	const iconItem = icon === undefined ? undefined : item(icon, skipped);
	if (iconItem !== undefined) out.icon = iconItem;
	return out;
}

const member = (c: Compound) => ({
	uuid: uuidOf(c, "questIDHigh", "questIDLow"),
	x: c.int("x") ?? 0,
	y: c.int("y") ?? 0,
});

const decode = (bytes: Buffer) => new TextDecoder("utf-8").decode(bytes);

/** The quest book of the pack, or `null` when the pack has none (the collector is then `absent`). */
export async function readQuestBook(zip: Zip): Promise<QuestBook | null> {
	const dirs = zip.names
		.filter((n) => n.endsWith(SETTINGS))
		.map((n) => n.slice(0, -SETTINGS.length))
		.sort(compareStrings);
	if (dirs.length > 0) return readDirectory(zip, dirs[0] as string);
	for (const suffix of SINGLE) {
		const file = zip.names
			.filter((n) => n.endsWith(suffix))
			.sort(compareStrings)[0];
		if (file !== undefined) return readSingle(zip, file);
	}
	return null;
}

/** The single-file layout: `questDatabase` and `questLines` in one document. */
async function readSingle(zip: Zip, file: string): Promise<QuestBook> {
	const bytes = await zip.read(file);
	const doc = Compound.of(
		parseBq(decode(file.endsWith(".gz") ? gunzipSync(bytes) : bytes)),
	);
	if (doc === undefined) throw new Error(`${file} does not hold a JSON object`);
	const skipped = new Counter();
	const notes = [
		`${file.slice(file.indexOf("config/"))}, format ${doc.string("format") ?? "unknown"}`,
	];
	const quests = new Map<string, raw.QuestRecord>();
	let repeated = 0;
	for (const [position, t] of doc.list("questDatabase").entries()) {
		const c = Compound.of(t.value);
		if (c === undefined) continue;
		const q = quest(c, position, skipped);
		if (quests.has(q.uuid)) repeated++;
		else quests.set(q.uuid, q);
	}
	if (repeated > 0)
		notes.push(`${repeated} quests repeat an id; the first is kept`);
	// Chapters in the book's order: by `order`, then by position in the file.
	const raws = doc
		.list("questLines")
		.flatMap((t, i) => {
			const c = Compound.of(t.value);
			return c === undefined
				? []
				: [{ c, order: c.int("order") ?? Number.MAX_SAFE_INTEGER, i }];
		})
		.sort((a, b) => a.order - b.order || a.i - b.i);
	const lines = raws.map(({ c }, order) =>
		line(
			c,
			order,
			c.list("quests").flatMap((t) => {
				const m = Compound.of(t.value);
				return m === undefined ? [] : [member(m)];
			}),
			skipped,
		),
	);
	return finish(
		[...quests.values()],
		lines,
		[...notes, ...skipped.notes()],
		repeated > 0 || skipped.any,
	);
}

/** The directory layout alu read from 2.9.0: one JSON file per quest and per chapter entry. */
async function readDirectory(zip: Zip, root: string): Promise<QuestBook> {
	const base = root + DIR;
	const skipped = new Counter();
	const notes = [`${base.slice(base.indexOf("config/"))} (one file per quest)`];
	const unreadable: string[] = [];
	const load = async (name: string): Promise<Compound | undefined> => {
		try {
			const c = Compound.of(parseBq(decode(await zip.read(name))));
			if (c === undefined) throw new Error("not a JSON object");
			return c;
		} catch (error) {
			unreadable.push(`${name}: ${(error as Error).message}`);
			return undefined;
		}
	};
	// Quest files in the zip's entry order, which is the order alu walks them in.
	const quests = new Map<string, raw.QuestRecord>();
	let repeated = 0;
	let position = 0;
	for (const name of zip.names) {
		if (!name.startsWith(`${base}Quests/`) || !name.endsWith(".json")) continue;
		const doc = await load(name);
		if (doc === undefined) continue;
		const q = quest(doc, position++, skipped);
		if (quests.has(q.uuid)) repeated++;
		else quests.set(q.uuid, q);
	}
	if (repeated > 0)
		notes.push(
			`${repeated} quest files repeat an id; the first in the zip is kept`,
		);
	const names = [...zip.names].sort(compareStrings);
	const found = new Map<
		string,
		{ doc: Compound; members: ReturnType<typeof member>[] }
	>();
	for (const name of names) {
		if (
			!name.startsWith(`${base}QuestLines/`) ||
			!name.endsWith("/QuestLine.json")
		)
			continue;
		const doc = await load(name);
		if (doc === undefined) continue;
		const folder = name.slice(0, -"QuestLine.json".length);
		const members: ReturnType<typeof member>[] = [];
		for (const entry of names) {
			if (
				!entry.startsWith(folder) ||
				!entry.endsWith(".json") ||
				entry === name
			)
				continue;
			const e = await load(entry);
			if (e !== undefined) members.push(member(e));
		}
		found.set(uuidOf(doc, "questLineIDHigh", "questLineIDLow"), {
			doc,
			members,
		});
	}
	// QuestLinesOrder.txt lists chapters by base64 id; the ones it leaves out follow, by id.
	const order: string[] = [];
	const orderFile = `${base}QuestLinesOrder.txt`;
	if (zip.has(orderFile)) {
		for (const row of decode(await zip.read(orderFile)).split("\n")) {
			const colon = row.indexOf(":");
			const uuid = uuidFromLangKey(colon < 0 ? row : row.slice(0, colon));
			if (uuid !== null && found.has(uuid) && !order.includes(uuid))
				order.push(uuid);
		}
	}
	// A UUID's text order is alu's id order (legacy numbers first, by value; then the rest), see compareQuestIds.
	order.push(
		...[...found.keys()].filter((u) => !order.includes(u)).sort(compareStrings),
	);
	const lines = order.map((uuid, i) => {
		const { doc, members } = found.get(uuid) as {
			doc: Compound;
			members: ReturnType<typeof member>[];
		};
		return line(doc, i, members, skipped);
	});
	if (unreadable.length > 0)
		notes.push(
			`${unreadable.length} files not readable as JSON, left out (first: ${unreadable[0]})`,
		);
	return finish(
		[...quests.values()],
		lines,
		[...notes, ...skipped.notes()],
		repeated > 0 || unreadable.length > 0 || skipped.any,
	);
}

function finish(
	quests: raw.QuestRecord[],
	lines: raw.QuestLineRecord[],
	notes: string[],
	partial: boolean,
): QuestBook {
	quests.sort((a, b) => compareStrings(a.uuid, b.uuid));
	return { quests, lines, notes, partial };
}
