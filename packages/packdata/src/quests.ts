import {
	compareQuestIds,
	type NbtCompound,
	questUuid,
	WILDCARD_META,
} from "@gtnh-almanac/schema";
import type {
	QuestItem,
	QuestLinesFile,
	QuestReward,
	QuestRow,
	QuestTask,
} from "./contract.ts";
import { JsonLines, type WrittenFile, writeJson } from "./files.ts";
import { untypedNbt } from "./nbt.ts";
import { PRIMARY_LANG, parseItemKey, type Source } from "./source.ts";

/** The tables the quest book is read from (DESIGN §5.3, M6). */
export const QUEST_TABLES = [
	"quests",
	"quest_lines",
	"quest_line_members",
	"quest_prerequisites",
	"quest_tasks",
	"quest_task_items",
	"quest_rewards",
	"quest_reward_items",
	"quest_text",
	"quest_line_text",
] as const;

export interface QuestStats {
	files: WrittenFile[];
	quests: number;
	lines: number;
	translated: number;
}

/** "bq_standard:retrieval" reads better as "retrieval" (alu `kind`). */
const kind = (type: string) =>
	type.slice(type.lastIndexOf(":") + 1) || "unknown";

interface Text {
	title: string;
	description: string;
}

/** Rows grouped by their first column, in query order. */
function grouped<T extends Record<string, unknown>>(
	rows: Iterable<T>,
	key: (row: T) => string,
): Map<string, T[]> {
	const out = new Map<string, T[]>();
	for (const row of rows) {
		const k = key(row);
		const list = out.get(k);
		if (list === undefined) out.set(k, [row]);
		else list.push(row);
	}
	return out;
}

/**
 * `quests.jsonl` and `questlines.json` from the M6 quest tables, as alu's `make-packdata.py quests` writes
 * them: quests in book order (chapter by chapter, each where it first appears, then the ones in no chapter by
 * id), names and descriptions in the chosen language with English where it has none, and `en`/`descEn` only
 * when they differ. A `[questlink]<id>[/questlink]` to a quest of the book is spelled out with that quest's
 * name, as alu does.
 */
export function writeQuests(src: Source, outDir: string): QuestStats | null {
	if (!QUEST_TABLES.every((t) => src.hasTable(t))) return null;
	const db = src.data;
	const quests = db
		.prepare(
			"SELECT quest, main, visibility, logic, task_logic, repeat, auto_claim FROM quests",
		)
		.all() as {
		quest: string;
		main: number;
		visibility: string | null;
		logic: string;
		task_logic: string;
		repeat: number | null;
		auto_claim: number;
	}[];
	const chapters = db
		.prepare("SELECT line FROM quest_lines ORDER BY ordinal")
		.all() as { line: string }[];
	if (quests.length === 0 || chapters.length === 0) return null;
	const known = new Set(quests.map((q) => q.quest));

	const texts = (table: "quest_text" | "quest_line_text", column: string) => {
		const own = new Map<string, Text>();
		const english = new Map<string, Text>();
		for (const row of db
			.prepare(
				`SELECT ${column} AS id, lang, title, description FROM ${table} WHERE lang IN (?, ?)`,
			)
			.iterate(src.lang, PRIMARY_LANG) as Iterable<{
			id: string;
			lang: string;
			title: string;
			description: string;
		}>) {
			const t = { title: row.title, description: row.description };
			if (row.lang === src.lang) own.set(row.id, t);
			if (row.lang === PRIMARY_LANG) english.set(row.id, t);
		}
		return { own, english };
	};
	const questText = texts("quest_text", "quest");
	const lineText = texts("quest_line_text", "line");
	const titleOf = (id: string) =>
		questText.own.get(id)?.title || questText.english.get(id)?.title || "";
	const zh = src.lang.toLowerCase().startsWith("zh");
	const links = (text: string) =>
		text.replace(/\[questlink\](.*?)\[\/questlink\]/gs, (_, id: string) => {
			if (!known.has(id)) return id;
			return zh
				? `“${titleOf(id)}”（任务 ${id}）`
				: `“${titleOf(id)}” (quest ${id})`;
		});
	/** alu `names_of`: the language's text where there is one, English otherwise. */
	const named = (
		id: string,
		{ own, english }: { own: Map<string, Text>; english: Map<string, Text> },
	) => {
		const en = english.get(id)?.title ?? "";
		const name = own.get(id)?.title || en;
		const descEn = links(english.get(id)?.description ?? "");
		const desc = links(own.get(id)?.description ?? "") || descEn;
		return {
			name: name || questUuid(id),
			...(en !== "" && en !== name ? { en } : {}),
			desc,
			...(descEn !== "" && descEn !== desc ? { descEn } : {}),
		};
	};

	const stackNbt = new Map<number, string>();
	for (const row of db
		.prepare("SELECT subject, nbt FROM stacks")
		.iterate() as Iterable<{ subject: number; nbt: string }>)
		stackNbt.set(row.subject, row.nbt);
	const stackItem = new Map<number, number>();
	for (const row of db
		.prepare("SELECT subject, item FROM stacks")
		.iterate() as Iterable<{ subject: number; item: number }>)
		stackItem.set(row.subject, row.item);

	type ItemRow = {
		quest: string;
		at: number;
		subject: number;
		amount: number;
		ore: string | null;
		nbt: string | null;
	};
	/** A task's or reward's items, and its fluids apart. */
	const itemsOf = (rows: readonly ItemRow[]) => {
		const items: QuestItem[] = [];
		const fluids: { fluid: string; mb: number }[] = [];
		for (const r of rows) {
			const s = src.subject(r.subject);
			if (s.kind === "fluid") {
				fluids.push({ fluid: s.key, mb: r.amount });
				continue;
			}
			const itemSubject =
				s.kind === "stack" ? stackItem.get(r.subject) : r.subject;
			if (itemSubject === undefined) continue;
			const { registry, meta } = parseItemKey(src.subject(itemSubject).key);
			const nbt =
				s.kind === "stack" ? (stackNbt.get(r.subject) ?? null) : r.nbt;
			items.push({
				id: registry,
				...(meta === WILDCARD_META ? {} : { meta }),
				count: Math.max(1, r.amount),
				...(r.ore === null ? {} : { ore: r.ore }),
				...(nbt === null
					? {}
					: { nbt: untypedNbt(JSON.parse(nbt) as NbtCompound) }),
			});
		}
		return { items, fluids };
	};

	const prerequisites = grouped(
		db
			.prepare(
				"SELECT quest, prerequisite FROM quest_prerequisites ORDER BY quest, ordinal",
			)
			.iterate() as Iterable<{ quest: string; prerequisite: string }>,
		(r) => r.quest,
	);
	const taskItems = grouped(
		db
			.prepare(
				"SELECT quest, task AS at, subject, amount, ore, nbt FROM quest_task_items ORDER BY quest, task, slot",
			)
			.iterate() as Iterable<ItemRow>,
		(r) => `${r.quest}\0${r.at}`,
	);
	const rewardItems = grouped(
		db
			.prepare(
				"SELECT quest, reward AS at, subject, amount, ore, nbt FROM quest_reward_items ORDER BY quest, reward, slot",
			)
			.iterate() as Iterable<ItemRow>,
		(r) => `${r.quest}\0${r.at}`,
	);
	const tasks = grouped(
		db
			.prepare(
				"SELECT quest, task, type, consume, any_one, ignore_nbt, allow, target, count, range, location FROM quest_tasks ORDER BY quest, task",
			)
			.iterate() as Iterable<{
			quest: string;
			task: number;
			type: string;
			consume: number | null;
			any_one: number;
			ignore_nbt: number;
			allow: string | null;
			target: string | null;
			count: number | null;
			range: number | null;
			location: string | null;
		}>,
		(r) => r.quest,
	);
	const rewards = grouped(
		db
			.prepare(
				"SELECT quest, reward, type, completes, amount, levels FROM quest_rewards ORDER BY quest, reward",
			)
			.iterate() as Iterable<{
			quest: string;
			reward: number;
			type: string;
			completes: string | null;
			amount: number | null;
			levels: number | null;
		}>,
		(r) => r.quest,
	);
	const members = grouped(
		db
			.prepare(
				"SELECT line, quest FROM quest_line_members ORDER BY line, ordinal",
			)
			.iterate() as Iterable<{ line: string; quest: string }>,
		(r) => r.line,
	);

	const linesOf = new Map<string, string[]>();
	const book: string[] = [];
	const placed = new Set<string>();
	const lines: QuestLinesFile["lines"] = chapters.map(({ line }) => {
		const quests = (members.get(line) ?? []).map((m) => m.quest);
		for (const q of quests) {
			linesOf.set(q, [...(linesOf.get(q) ?? []), line]);
			if (!placed.has(q)) {
				placed.add(q);
				book.push(q);
			}
		}
		return { id: line, ...named(line, lineText), quests };
	});
	book.push(
		...quests
			.map((q) => q.quest)
			.filter((q) => !placed.has(q))
			.sort(compareQuestIds),
	);

	const byId = new Map(quests.map((q) => [q.quest, q]));
	const out = new JsonLines(outDir, "quests.jsonl");
	for (const id of book) {
		const q = byId.get(id);
		if (q === undefined) continue;
		const row: QuestRow = {
			id,
			...named(id, questText),
			lines: linesOf.get(id) ?? [],
			main: q.main === 1,
			...(q.visibility !== null && q.visibility !== "NORMAL"
				? { visibility: q.visibility as NonNullable<QuestRow["visibility"]> }
				: {}),
			pre: (prerequisites.get(id) ?? []).map((p) => p.prerequisite),
			logic: q.logic as QuestRow["logic"],
			taskLogic: q.task_logic as QuestRow["taskLogic"],
			...(q.repeat === null ? {} : { repeat: q.repeat }),
			...(q.auto_claim === 1 ? { autoClaim: true as const } : {}),
			tasks: (tasks.get(id) ?? []).map((t): QuestTask => {
				const { items, fluids } = itemsOf(
					taskItems.get(`${id}\0${t.task}`) ?? [],
				);
				return {
					type: kind(t.type),
					...(items.length > 0 ? { items } : {}),
					...(items.length > 0 && t.any_one === 1
						? { anyOne: true as const }
						: {}),
					...(items.length > 0 && t.ignore_nbt === 1
						? { ignoreNBT: true as const }
						: {}),
					...(t.consume === null ? {} : { consume: t.consume === 1 }),
					...(fluids.length > 0 ? { fluids } : {}),
					...(t.allow === null
						? {}
						: {
								allow: JSON.parse(t.allow) as NonNullable<QuestTask["allow"]>,
							}),
					...(t.target === null ? {} : { target: t.target }),
					...(t.count === null ? {} : { count: t.count }),
					...(t.range === null ? {} : { range: t.range }),
					...(t.location === null
						? {}
						: {
								location: JSON.parse(t.location) as NonNullable<
									QuestTask["location"]
								>,
							}),
				};
			}),
			rewards: (rewards.get(id) ?? []).map((r): QuestReward => {
				const { items } = itemsOf(rewardItems.get(`${id}\0${r.reward}`) ?? []);
				return {
					type: kind(r.type),
					...(items.length > 0 ? { items } : {}),
					...(r.completes === null ? {} : { quest: r.completes }),
					...(r.amount === null
						? {}
						: { amount: r.amount, levels: r.levels === 1 }),
				};
			}),
		};
		out.add(row);
	}
	const translated = quests.filter(
		(q) => (questText.own.get(q.quest)?.title ?? "") !== "",
	).length;
	return {
		files: [
			out.close(),
			writeJson(outDir, "questlines.json", { lines }, lines.length),
		],
		quests: quests.length,
		lines: lines.length,
		translated,
	};
}
