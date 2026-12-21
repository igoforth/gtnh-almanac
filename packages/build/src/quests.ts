import {
	canonicalJson,
	compareQuestIds,
	compareStrings,
	type Json,
	questId,
	type raw,
	uuidFromLangKey,
	WILDCARD_META,
} from "@gtnh-almanac/schema";
import type { Findings } from "./findings.ts";
import type {
	Model,
	QuestItemRow,
	QuestRewardRow,
	QuestTaskRow,
	TextRow,
} from "./model.ts";
import { plainName, plainText } from "./text.ts";

// The quest book into the M6 tables (DESIGN §5.3), with alu's rules from make-packdata.py `cmd_quests`: ids by
// `short_id`, plain text, defaults, and each chapter's order (prerequisite depth, then canvas position).

/** The pack's own text is English; other languages come from language files (DESIGN §12.5, M9). */
const PACK_LANG = "en_US";

/** Of several records for one id, the one with the smallest canonical JSON, so record order cannot matter. */
function byId<T extends { uuid: string }>(
	records: readonly T[],
): { kept: Map<string, T>; repeated: number } {
	const kept = new Map<string, { record: T; content: string }>();
	let repeated = 0;
	for (const record of records) {
		const content = canonicalJson(record as unknown as Json);
		const existing = kept.get(record.uuid);
		if (existing !== undefined) repeated++;
		if (existing === undefined || content < existing.content)
			kept.set(record.uuid, { record, content });
	}
	return {
		kept: new Map([...kept].map(([uuid, { record }]) => [uuid, record])),
		repeated,
	};
}

/** The model being filled, and the item references of the book that the game data lacks (for the notes). */
interface Book {
	model: Model;
	unknown: Set<string>;
}

/** An item a quest names; alu's rules: meta absent, negative or 32767 is any variant, a count below 1 is 1. */
function questItem(book: Book, item: raw.QuestItem): QuestItemRow {
	const meta =
		item.m === undefined || item.m < 0 || item.m === WILDCARD_META
			? WILDCARD_META
			: item.m;
	const { ref, nbt, known } = book.model.namedItem(item.r, meta, item.nbt);
	if (!known) book.unknown.add(ref);
	return {
		subject: ref,
		amount: Math.max(1, item.n),
		ore: item.ore ?? null,
		nbt,
	};
}

/** `bq_standard:hunt` → `hunt`, as alu's `kind()` names task and reward types. */
const kind = (type: string) =>
	type.slice(type.lastIndexOf(":") + 1) || "unknown";

function task(book: Book, t: raw.QuestTask): QuestTaskRow {
	const items = t.items.map((i) => questItem(book, i));
	const fluids = t.fluids.map((f) => ({
		subject: book.model.subject("fluid", f.f),
		amount: f.l,
		ore: null,
		nbt: null,
	}));
	let location: string | null = null;
	if (t.location !== undefined) {
		const l = t.location;
		const place: { [key: string]: Json } = {};
		if (l.name !== "") place.name = plainName(l.name);
		if (l.dim !== undefined) place.dim = l.dim;
		// Without a range anywhere in the dimension counts and the position means nothing.
		if (l.range !== undefined && l.range >= 0) {
			place.x = l.x;
			place.y = l.y;
			place.z = l.z;
			place.range = l.range;
		}
		if (l.biome !== undefined && l.biome >= 0) place.biome = l.biome;
		if (l.structure !== "") place.structure = l.structure;
		if (l.invert) place.invert = true;
		location = canonicalJson(place);
	}
	const allow =
		t.allow === undefined
			? null
			: canonicalJson(
					(["craft", "smelt", "anvil"] as const).filter((w) => t.allow?.[w]),
				);
	const hasTarget = t.target !== undefined;
	return {
		type: t.type,
		consume: t.consume ?? null,
		anyOne: items.length > 0 && t.anyOne,
		ignoreNbt: items.length > 0 && t.ignoreNbt,
		allow,
		target: t.target ?? null,
		count: hasTarget ? Math.max(1, t.count ?? 1) : null,
		range:
			hasTarget && kind(t.type) !== "hunt" && t.range !== undefined
				? t.range
				: null,
		location,
		items: [...items, ...fluids],
	};
}

function reward(book: Book, r: raw.QuestReward): QuestRewardRow {
	return {
		type: r.type,
		completes: r.quest === undefined ? null : questId(r.quest),
		amount: r.amount ?? null,
		levels: r.amount === undefined ? null : r.levels,
		items: r.items.map((i) => questItem(book, i)),
	};
}

/**
 * How deep each quest sits behind its prerequisites, as alu computes it: a quest with none known has depth 0,
 * any other one more than its deepest known prerequisite. Inside a prerequisite cycle the open quest counts as 0,
 * so the result depends on where walks start: `order`, the quest database's order, as alu walks it.
 */
function depths(
	requires: ReadonlyMap<string, readonly string[]>,
	order: readonly string[],
): Map<string, number> {
	const depth = new Map<string, number>();
	for (const start of order) {
		const stack = [start];
		while (stack.length > 0) {
			const q = stack[stack.length - 1] as string;
			if (depth.has(q)) {
				stack.pop();
				continue;
			}
			const pre = (requires.get(q) ?? []).filter((p) => requires.has(p));
			const waiting = pre.filter((p) => !depth.has(p) && !stack.includes(p));
			if (waiting.length > 0) {
				stack.push(...waiting);
				continue;
			}
			depth.set(q, 1 + Math.max(-1, ...pre.map((p) => depth.get(p) ?? 0)));
			stack.pop();
		}
	}
	return depth;
}

/** Fills quests, chapters, prerequisites, tasks, rewards and their text from the static stage's records. */
export function addQuestBook(
	model: Model,
	records: readonly raw.QuestRecord[],
	lineRecords: readonly raw.QuestLineRecord[],
	findings: Findings,
): void {
	const book: Book = { model, unknown: new Set() };
	const quests = byId(records);
	const lines = byId(lineRecords);
	if (quests.repeated > 0)
		findings.note(
			`quests: ${quests.repeated} records repeat a quest id; the smallest is kept`,
		);
	if (lines.repeated > 0)
		findings.note(
			`quests: ${lines.repeated} chapters repeat an id; the smallest is kept`,
		);
	const ids = new Map([...quests.kept.keys()].map((u) => [u, questId(u)]));
	const known = new Set(ids.values());

	let links = 0;
	let unresolved = 0;
	const link = (encoded: string) => {
		const uuid = uuidFromLangKey(encoded);
		const id = uuid === null ? undefined : ids.get(uuid);
		if (id === undefined) {
			unresolved++;
			return null;
		}
		links++;
		return id;
	};
	const text = (name: string, desc: string): Map<string, TextRow> =>
		new Map([
			[
				PACK_LANG,
				{
					title: plainName(name),
					description: plainText(desc, link),
					source: "pack",
				},
			],
		]);

	const requires = new Map<string, string[]>();
	let unknownPre = 0;
	for (const [uuid, q] of quests.kept) {
		const id = ids.get(uuid) as string;
		const pre = q.pre.map(questId);
		unknownPre += pre.filter((p) => !known.has(p)).length;
		requires.set(id, pre);
		model.quests.set(id, {
			main: q.main,
			visibility:
				q.visibility === undefined || q.visibility === "" ? null : q.visibility,
			logic: q.logic || "AND",
			taskLogic: q.taskLogic || "AND",
			repeat: q.repeat !== undefined && q.repeat >= 0 ? q.repeat : null,
			autoClaim: q.autoClaim,
			icon: q.icon === undefined ? null : questItem(book, q.icon).subject,
			pre,
			tasks: q.tasks.map((t) => task(book, t)),
			rewards: q.rewards.map((r) => reward(book, r)),
			text: text(q.name, q.desc),
		});
	}
	if (unknownPre > 0)
		findings.note(
			`quests: ${unknownPre} prerequisites name a quest the book lacks`,
		);

	// Chapters in the book's order; each chapter's quests prerequisites first, then top to bottom, left to right.
	const walk = [...quests.kept.values()]
		.sort((a, b) => a.position - b.position || compareStrings(a.uuid, b.uuid))
		.map((q) => ids.get(q.uuid) as string);
	const depth = depths(requires, walk);
	const ordered = [...lines.kept.values()].sort(
		(a, b) => a.order - b.order || compareStrings(a.uuid, b.uuid),
	);
	let missingMembers = 0;
	ordered.forEach((line, ordinal) => {
		const members = line.quests
			.map((m) => ({ quest: questId(m.uuid), x: m.x, y: m.y }))
			.filter((m) => {
				if (!known.has(m.quest)) missingMembers++;
				return known.has(m.quest);
			})
			.sort(
				(a, b) =>
					(depth.get(a.quest) ?? 0) - (depth.get(b.quest) ?? 0) ||
					a.y - b.y ||
					a.x - b.x ||
					compareQuestIds(a.quest, b.quest),
			);
		const seen = new Set<string>();
		model.questLines.set(questId(line.uuid), {
			ordinal,
			visibility:
				line.visibility === undefined || line.visibility === ""
					? null
					: line.visibility,
			icon: line.icon === undefined ? null : questItem(book, line.icon).subject,
			text: text(line.name, line.desc),
			members: members.filter((m) => !seen.has(m.quest) && seen.add(m.quest)),
		});
	});
	if (missingMembers > 0)
		findings.note(
			`quests: ${missingMembers} chapter entries name a quest the book lacks, left out`,
		);
	if (book.unknown.size > 0)
		findings.note(
			`quests: ${book.unknown.size} item references name no item of the game data (a damaged tool names its damage value; DESIGN §6.1 keys it at meta 0)`,
		);
	if (links > 0 || unresolved > 0)
		findings.note(
			`quests: ${links} links to other quests kept${unresolved > 0 ? `, ${unresolved} that name no quest of the book left as written` : ""}`,
		);
}
