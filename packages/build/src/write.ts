import { rm } from "node:fs/promises";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
	canonicalJson,
	compareStrings,
	DATA_DDL,
	DATA_DDL_LATE,
	subjectRef,
} from "@gtnh-almanac/schema";
import { type ContentHashes, contentHashes } from "./dump.ts";
import { type Model, TOOLTIP_MODES } from "./model.ts";

const bit = (value: boolean) => (value ? 1 : 0);
const bitOrNull = (value: boolean | null) =>
	value === null ? null : bit(value);
const byKey = <T>(map: ReadonlyMap<string, T>) =>
	[...map.entries()].sort(([a], [b]) => compareStrings(a, b));

export interface WriteResult {
	hashes: ContentHashes;
	/** Problems `PRAGMA foreign_key_check` and `integrity_check` found; empty for a sound file. */
	integrity: string[];
}

/**
 * Writes `data.sqlite`: in memory with foreign keys on, rows in key order, the index and FTS last,
 * then `VACUUM INTO` the output path (DESIGN §5.1). `dataset` gets `content_hash` added.
 */
export async function writeData(
	model: Model,
	dataset: ReadonlyMap<string, string>,
	outPath: string,
): Promise<WriteResult> {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = OFF;");
	db.exec(DATA_DDL);

	const ids = new Map<string, number>();
	const subjects = [...model.subjects.values()].sort(
		(a, b) => compareStrings(a.kind, b.kind) || compareStrings(a.key, b.key),
	);
	const id = (ref: string) => {
		const value = ids.get(ref);
		if (value === undefined) throw new Error(`no subject ${ref}`);
		return value;
	};
	const insert = (sql: string) => {
		const statement = db.prepare(sql);
		return (...values: SQLInputValue[]) => statement.run(...values);
	};

	db.exec("BEGIN");
	const subject = insert(
		"INSERT INTO subjects (id, kind, key) VALUES (?, ?, ?)",
	);
	subjects.forEach((s, i) => {
		ids.set(subjectRef(s.kind, s.key), i + 1);
		subject(i + 1, s.kind, s.key);
	});

	const item = insert("INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
	for (const [key, r] of byKey(model.items)) {
		item(
			id(subjectRef("item", key)),
			r.registry,
			r.meta,
			r.modId,
			bit(r.inNei),
			r.neiIndex,
			r.maxStack,
			bitOrNull(r.block),
			r.unlocalized,
		);
	}
	const stack = insert("INSERT INTO stacks VALUES (?, ?, ?)");
	for (const [key, s] of byKey(model.stacks))
		stack(id(subjectRef("stack", key)), id(subjectRef("item", s.item)), s.nbt);

	const fluid = insert("INSERT INTO fluids VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
	for (const [key, f] of byKey(model.fluids)) {
		fluid(
			id(subjectRef("fluid", key)),
			f.modId,
			f.temperature,
			f.density,
			f.viscosity,
			f.luminosity,
			bit(f.gaseous),
			f.color,
			f.unlocalized,
		);
	}

	const oreMember = insert("INSERT INTO ore_members VALUES (?, ?, ?)");
	for (const [ore, members] of byKey(model.oreMembers)) {
		for (const [, m] of byKey(members))
			oreMember(id(subjectRef("ore", ore)), m.registry, m.meta);
	}
	const choiceMember = insert("INSERT INTO choice_members VALUES (?, ?, ?, ?)");
	for (const [key, members] of byKey(model.choices))
		members.forEach((m, i) =>
			choiceMember(id(subjectRef("choice", key)), i, id(m.ref), m.amount),
		);

	const name = insert("INSERT INTO names VALUES (?, ?, ?, ?)");
	const searchRows: [string, string, string, string][] = [];
	for (const ref of [...model.names.keys()].sort()) {
		const s = model.subjects.get(ref);
		for (const [lang, n] of byKey(model.names.get(ref) ?? new Map())) {
			name(id(ref), lang, n.name, n.source);
			if (s !== undefined) searchRows.push([n.name, s.kind, s.key, lang]);
		}
	}

	const recipeCounts = new Map<string, number>();
	for (const r of model.recipes.values())
		recipeCounts.set(r.category, (recipeCounts.get(r.category) ?? 0) + 1);
	const category = insert(
		"INSERT INTO categories VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	);
	for (const [key, c] of byKey(model.categories)) {
		category(
			id(subjectRef("category", key)),
			c.native,
			c.source,
			c.family,
			c.modId,
			c.handlerClass,
			bit(c.grid),
			c.readMode,
			bit(c.truncated),
			recipeCounts.get(key) ?? 0,
		);
	}
	const machine = insert("INSERT INTO category_machines VALUES (?, ?, ?, ?)");
	for (const [key, list] of byKey(model.machines)) {
		for (const m of list)
			machine(
				id(subjectRef("category", key)),
				id(m.ref),
				m.ordinal,
				bit(m.multiblock),
			);
	}

	const recipe = insert(
		"INSERT INTO recipes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	);
	const slot = insert("INSERT INTO slots VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
	const gtCategory = insert("INSERT INTO gt_recipe_categories VALUES (?, ?)");
	const mobDrop = insert(
		"INSERT INTO mob_drops VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
	);
	byKey(model.recipes).forEach(([key, r], i) => {
		recipe(
			i + 1,
			key,
			id(subjectRef("category", r.category)),
			r.natural,
			r.eut,
			r.ticks,
			r.special,
			r.width,
			r.height,
			r.copies,
			bit(r.displayOnly),
			bit(r.hidden),
			r.extra,
		);
		r.drops.forEach((d, n) => {
			mobDrop(
				i + 1,
				n,
				d.type,
				bit(d.looting),
				bit(d.playerOnly),
				bit(d.variable),
				d.enchant ?? null,
				d.damages === undefined ? null : canonicalJson(d.damages),
				d.conditions === undefined ? null : canonicalJson(d.conditions),
			);
		});
		for (const s of r.slots)
			slot(
				i + 1,
				s.side,
				s.slot,
				id(subjectRef(s.kind, s.key)),
				s.amount,
				bit(s.consumed),
				s.chance,
				s.nbt,
				s.position,
			);
		for (const name of [...r.gtCategories].sort(compareStrings))
			gtCategory(i + 1, name);
	});

	const mod = insert("INSERT INTO mods VALUES (?, ?, ?, ?, ?)");
	for (const [key, m] of byKey(model.mods))
		mod(key, m.name, m.version, bit(m.onServer), bit(m.onClient));
	const collector = insert("INSERT INTO collectors VALUES (?, ?, ?, ?, ?, ?)");
	const collectors = [...model.collectors].sort(
		(a, b) =>
			compareStrings(a.side, b.side) ||
			compareStrings(a.collector, b.collector),
	);
	for (const c of collectors)
		collector(
			c.side,
			c.collector,
			c.status,
			c.rows,
			c.ms,
			canonicalJson(c.notes),
		);

	const tooltip = insert("INSERT INTO tooltips VALUES (?, ?, ?, ?)");
	for (const [ref, byLang] of byKey(model.tooltips))
		for (const [lang, t] of byKey(byLang))
			for (const mode of TOOLTIP_MODES) {
				const lines = t.modes[mode];
				if (lines !== undefined) tooltip(id(ref), lang, mode, lines);
			}
	const structure = insert(
		"INSERT INTO structures VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	);
	for (const [, st] of byKey(model.structures))
		structure(
			id(st.controller),
			st.tiers,
			st.maxTier,
			st.size,
			st.origin,
			st.facing,
			st.palette,
			st.runs,
		);
	const group = insert("INSERT INTO carving_groups VALUES (?, ?)");
	const member = insert("INSERT INTO carving_members VALUES (?, ?)");
	for (const [grp, c] of byKey(model.carving)) {
		group(grp, c.ore);
		for (const ref of [...c.members].sort(compareStrings)) member(grp, id(ref));
	}
	const g = model.generation;
	const dimension = insert("INSERT INTO dimensions VALUES (?, ?, ?, ?)");
	for (const [dim, d] of byKey(g.dimensions))
		dimension(dim, d.abbr, d.name, d.tier);
	const vein = insert("INSERT INTO ore_veins VALUES (?, ?, ?, ?, ?, ?, ?)");
	const veinMember = insert("INSERT INTO vein_members VALUES (?, ?, ?, ?)");
	const veinDim = insert("INSERT INTO vein_dimensions VALUES (?, ?, ?, ?)");
	for (const [key, v] of byKey(g.veins)) {
		vein(key, v.name, v.weight, v.size, v.density, v.minY, v.maxY);
		for (const o of v.ores) {
			const ref = g.veinOres.get(`${key}\u0000${o.role}`);
			veinMember(key, o.role, o.material, ref === undefined ? null : id(ref));
		}
		for (const d of v.dims) veinDim(key, d.dim, d.minY, d.maxY);
	}
	const small = insert("INSERT INTO small_ores VALUES (?, ?, ?, ?, ?)");
	const smallDim = insert("INSERT INTO small_ore_dimensions VALUES (?, ?)");
	const smallDrop = insert("INSERT INTO small_ore_drops VALUES (?, ?)");
	for (const [key, s] of byKey(g.smallOres)) {
		small(key, s.material, s.minY, s.maxY, s.perChunk);
		for (const dim of s.dims) smallDim(key, dim);
		for (const ref of [...(g.drops.get(key) ?? [])].sort(compareStrings))
			smallDrop(key, id(ref));
	}
	const deposit = insert(
		"INSERT INTO underground_fluids VALUES (?, ?, ?, ?, ?)",
	);
	for (const [, { ref, deposit: d }] of byKey(g.fluids))
		deposit(d.dim, id(ref), d.chance, d.min, d.max);

	const profile = insert("INSERT INTO overclock_profiles VALUES (?, ?)");
	for (const [ref, p] of byKey(model.overclocks.profiles)) profile(id(ref), p);
	const overclock = insert(
		"INSERT INTO overclocks VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	);
	for (const [, o] of byKey(model.overclocks.results))
		for (const [tier, ticks, eut] of o.tiers)
			overclock(
				o.profile,
				o.eut,
				o.ticks,
				o.heat,
				o.coil ?? "",
				tier,
				ticks,
				eut,
			);

	const block = insert("INSERT INTO blocks VALUES (?, ?, ?, ?, ?, ?, ?)");
	for (const [ref, b] of byKey(model.blocks))
		block(
			id(ref),
			b.color,
			b.colorTop,
			b.light,
			bit(b.falls),
			b.texture,
			b.textureTop,
		);

	// M6: the quest book and the guide (DESIGN §5.3).
	const idOrNull = (ref: string | null) => (ref === null ? null : id(ref));
	const boolOrNull = (value: boolean | null) =>
		value === null ? null : bit(value);
	const questLine = insert("INSERT INTO quest_lines VALUES (?, ?, ?, ?)");
	const lineText = insert("INSERT INTO quest_line_text VALUES (?, ?, ?, ?, ?)");
	const questRow = insert("INSERT INTO quests VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
	const questText = insert("INSERT INTO quest_text VALUES (?, ?, ?, ?, ?)");
	const prerequisite = insert(
		"INSERT INTO quest_prerequisites VALUES (?, ?, ?)",
	);
	const task = insert(
		"INSERT INTO quest_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	);
	const taskItem = insert(
		"INSERT INTO quest_task_items VALUES (?, ?, ?, ?, ?, ?, ?)",
	);
	const reward = insert("INSERT INTO quest_rewards VALUES (?, ?, ?, ?, ?, ?)");
	const rewardItem = insert(
		"INSERT INTO quest_reward_items VALUES (?, ?, ?, ?, ?, ?, ?)",
	);
	const lineMember = insert(
		"INSERT INTO quest_line_members VALUES (?, ?, ?, ?, ?)",
	);
	for (const [key, q] of byKey(model.quests)) {
		questRow(
			key,
			bit(q.main),
			q.visibility,
			q.logic,
			q.taskLogic,
			q.repeat,
			bit(q.autoClaim),
			idOrNull(q.icon),
		);
		for (const [lang, t] of byKey(q.text))
			questText(key, lang, t.title, t.description, t.source);
		q.pre.forEach((p, i) => prerequisite(key, i, p));
		q.tasks.forEach((t, i) => {
			task(
				key,
				i,
				t.type,
				boolOrNull(t.consume),
				bit(t.anyOne),
				bit(t.ignoreNbt),
				t.allow,
				t.target,
				t.count,
				t.range,
				t.location,
			);
			t.items.forEach((it, slot) =>
				taskItem(key, i, slot, id(it.subject), it.amount, it.ore, it.nbt),
			);
		});
		q.rewards.forEach((r, i) => {
			reward(key, i, r.type, r.completes, r.amount, boolOrNull(r.levels));
			r.items.forEach((it, slot) =>
				rewardItem(key, i, slot, id(it.subject), it.amount, it.ore, it.nbt),
			);
		});
	}
	for (const [key, l] of byKey(model.questLines)) {
		questLine(key, l.ordinal, l.visibility, idOrNull(l.icon));
		for (const [lang, t] of byKey(l.text))
			lineText(key, lang, t.title, t.description, t.source);
		l.members.forEach((m, i) => lineMember(key, m.quest, i, m.x, m.y));
	}
	const page = insert(
		"INSERT INTO guide_pages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	);
	for (const [, p] of byKey(model.guidePages))
		page(
			p.book,
			p.path,
			p.lang,
			p.title,
			p.parent,
			p.position,
			p.icon,
			p.items,
			p.quests,
			p.categories,
			p.author,
			p.date,
			p.markdown,
			p.source,
		);
	db.exec("COMMIT");

	db.exec(DATA_DDL_LATE);
	db.exec("BEGIN");
	const search = insert(
		"INSERT INTO search (name, kind, key, lang) VALUES (?, ?, ?, ?)",
	);
	for (const row of searchRows) search(...row);
	db.exec("COMMIT");

	const hashes = contentHashes(db);
	const datasetRow = insert("INSERT INTO dataset VALUES (?, ?)");
	for (const [key, value] of byKey(
		new Map([...dataset, ["content_hash", hashes.total]]),
	))
		datasetRow(key, value);

	const integrity = [
		...db
			.prepare("PRAGMA foreign_key_check")
			.all()
			.map((r) => `foreign key: ${JSON.stringify(r)}`),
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
