import {
	type ComparisonSlot,
	canonicalJson,
	canonicalNbt,
	choiceKey,
	choiceMemberRef,
	compareSlots,
	compareStrings,
	itemKey,
	type Json,
	type KeySlot,
	NBT_IDENTITY_ITEMS,
	NBT_IDENTITY_REGISTRIES,
	type NbtCompound,
	naturalKey,
	type raw,
	recipeIdentity,
	type SlotSide,
	type SubjectKind,
	stackKey,
	subjectRef,
	WILDCARD_META,
} from "@gtnh-almanac/schema";
import { emptyGeneration } from "./generation.ts";
import { emptyOverclocks, type MobDrop } from "./registries.ts";

export interface ItemRow {
	registry: string;
	meta: number;
	modId: string | null;
	inNei: boolean;
	neiIndex: number | null;
	maxStack: number | null;
	/** `null` when only the server saw the item: the block flag comes from the client's item list. */
	block: boolean | null;
	unlocalized: string | null;
}

export interface FluidRow {
	modId: string | null;
	temperature: number;
	density: number;
	viscosity: number;
	luminosity: number;
	gaseous: boolean;
	color: number;
	unlocalized: string | null;
}

export interface CategoryRow {
	native: string;
	source: "registry" | "nei";
	family: string;
	modId: string | null;
	handlerClass: string | null;
	grid: boolean;
	readMode: "registry" | "all" | "per-item";
	truncated: boolean;
}

export interface MachineRow {
	ref: string;
	ordinal: number;
	multiblock: boolean;
}

export interface SlotRow extends KeySlot {
	/** NBT that is data, not identity (DESIGN §6.1). */
	nbt: string | null;
	/** Index in the game's own list; `null` when that order is unknown or changes between launches (DESIGN §6.4). */
	position: number | null;
}

export interface RecipeRow {
	content: string;
	category: string;
	/** The game's own name for the entry (DESIGN §6.5). */
	natural: string | null;
	eut: number | null;
	ticks: number | null;
	special: number | null;
	width: number | null;
	height: number | null;
	extra: string | null;
	copies: number;
	displayOnly: boolean;
	hidden: boolean;
	/** GregTech's `RecipeCategory` names, one per distinct name among the merged copies. */
	gtCategories: Set<string>;
	slots: SlotRow[];
	/** Mob drop facts by output slot. */
	drops: readonly MobDrop[];
}

export interface ModRow {
	name: string;
	version: string;
	onServer: boolean;
	onClient: boolean;
}

export interface CollectorRow {
	side: "server" | "client" | "static";
	collector: string;
	status: raw.RunCollector["status"];
	rows: number;
	ms: number;
	notes: string[];
}

export interface NameRow {
	name: string;
	source: "game" | "translations" | "mod-lang" | "gregtech-lang";
}

export interface RecipeFields {
	category: string;
	/** Set for an entry the game names; its key then comes from the name. */
	natural?: string | undefined;
	drops?: readonly MobDrop[] | undefined;
	eut?: number | undefined;
	ticks?: number | undefined;
	special?: number | undefined;
	width?: number | undefined;
	height?: number | undefined;
	extra?: { [key: string]: Json } | undefined;
	displayOnly?: boolean | undefined;
	hidden?: boolean | undefined;
	/** GregTech's `RecipeCategory` name; not identity. */
	gtCategory?: string | undefined;
}

export const TOOLTIP_MODES = ["plain", "shift", "ctrl"] as const;
export type TooltipMode = (typeof TOOLTIP_MODES)[number];

/** One subject's tooltip in one language: canonical JSON lines per mode it has. */
export interface TooltipRow {
	/** Canonical JSON of the whole record, so the smallest of several wins whatever their order. */
	content: string;
	modes: Partial<Record<TooltipMode, string>>;
}

export interface StructureRow {
	controller: string;
	/** Canonical JSON, sorted ascending: with `controller`, the row's key. */
	tiers: string;
	maxTier: number;
	size: string;
	origin: string;
	facing: string;
	/** Canonical JSON array of item keys; entry 0 is air. */
	palette: string;
	runs: string;
	content: string;
}

export interface BlockRow {
	color: number;
	colorTop: number | null;
	light: number;
	falls: boolean;
	texture: string;
	textureTop: string | null;
	content: string;
}

export interface CarvingRow {
	/** The smallest ore name any record of the group gave, so record order cannot change it. */
	ore: string | null;
	/** Member item refs. */
	members: Set<string>;
}

/** Where a quest or guide text row comes from (DESIGN §12.5): `pack` is the pack's own quest or guide file. */
export type TextSource = "pack" | "pack-lang" | "translations";

export interface TextRow {
	title: string;
	description: string;
	source: TextSource;
}

/** An item or fluid a quest names: its subject ref, amount, and the ore name and data NBT that come with it. */
export interface QuestItemRow {
	subject: string;
	amount: number;
	ore: string | null;
	nbt: string | null;
}

export interface QuestTaskRow {
	type: string;
	consume: boolean | null;
	anyOne: boolean;
	ignoreNbt: boolean;
	/** Canonical JSON array of `craft`, `smelt`, `anvil`. */
	allow: string | null;
	target: string | null;
	count: number | null;
	range: number | null;
	/** Canonical JSON of alu's location object. */
	location: string | null;
	/** Items, then fluids. */
	items: QuestItemRow[];
}

export interface QuestRewardRow {
	type: string;
	completes: string | null;
	amount: number | null;
	levels: boolean | null;
	items: QuestItemRow[];
}

export interface QuestRow {
	main: boolean;
	visibility: string | null;
	logic: string;
	taskLogic: string;
	repeat: number | null;
	autoClaim: boolean;
	icon: string | null;
	pre: string[];
	tasks: QuestTaskRow[];
	rewards: QuestRewardRow[];
	/** Language → text. */
	text: Map<string, TextRow>;
}

export interface QuestLineRow {
	ordinal: number;
	visibility: string | null;
	icon: string | null;
	text: Map<string, TextRow>;
	/** In alu's chapter order. */
	members: { quest: string; x: number; y: number }[];
}

export interface GuidePageRow {
	book: string;
	path: string;
	lang: string;
	title: string | null;
	parent: string | null;
	position: number | null;
	/** Canonical JSON, as alu writes the items of a page. */
	icon: string | null;
	items: string;
	quests: string;
	categories: string;
	author: string | null;
	date: string | null;
	markdown: string;
	source: TextSource;
}

interface Resolved {
	kind: SubjectKind;
	key: string;
	amount: number;
	nbt: string | null;
}

/** A stack's canonical NBT; an empty compound counts as no NBT (DESIGN §6.1). */
export const nbtOf = (s: raw.StackForm): string | null =>
	s.nbt === undefined || Object.keys(s.nbt).length === 0
		? null
		: canonicalNbt(s.nbt);

const minNullable = (a: string | null, b: string | null) =>
	a === null || b === null ? null : a < b ? a : b;

/** Everything a build writes, keyed by identity. Rows get integer ids only when the file is written. */
export class Model {
	readonly subjects = new Map<string, { kind: SubjectKind; key: string }>();
	readonly items = new Map<string, ItemRow>();
	readonly stacks = new Map<string, { item: string; nbt: string }>();
	readonly fluids = new Map<string, FluidRow>();
	readonly oreMembers = new Map<
		string,
		Map<string, { registry: string; meta: number }>
	>();
	/** Choice key → members in key order, each with its own amount when that differs from the slot's. */
	readonly choices = new Map<
		string,
		{ ref: string; amount: number | null }[]
	>();
	readonly names = new Map<string, Map<string, NameRow>>();
	readonly categories = new Map<string, CategoryRow>();
	readonly machines = new Map<string, MachineRow[]>();
	readonly recipes = new Map<string, RecipeRow>();
	readonly mods = new Map<string, ModRow>();
	readonly collectors: CollectorRow[] = [];
	/** Subject ref → language → tooltip. */
	readonly tooltips = new Map<string, Map<string, TooltipRow>>();
	/** `<controller ref> <tiers>` → structure. */
	readonly structures = new Map<string, StructureRow>();
	/** Chisel group → its ore and members. */
	readonly carving = new Map<string, CarvingRow>();
	/** Ore veins, small ores and underground fluids. */
	readonly generation = emptyGeneration();
	/** What GregTech's overclock calculator gives per distinct recipe input. */
	readonly overclocks = emptyOverclocks();
	/** Item ref → block. */
	readonly blocks = new Map<string, BlockRow>();
	/** Quest id → quest (DESIGN §6.6). */
	readonly quests = new Map<string, QuestRow>();
	/** Chapter id → chapter. */
	readonly questLines = new Map<string, QuestLineRow>();
	/** `<book>\0<path>\0<lang>` → page. */
	readonly guidePages = new Map<string, GuidePageRow>();

	/** Stack keys NEI lists as entries of their own: their NBT is identity. */
	readonly neiStacks = new Set<string>();
	/** Sorted ore member sets → the ore names that have exactly that set. */
	private oreIndex: Map<string, string[]> | null = null;
	/** Item key → distinct data NBT values seen in slots (allowlist candidates, DESIGN §6.1). */
	readonly slotNbt = new Map<string, Set<string>>();
	readonly collisions = { recipes: [] as string[], categories: [] as string[] };
	clampedEut = 0;

	subject(kind: SubjectKind, key: string): string {
		const ref = subjectRef(kind, key);
		if (!this.subjects.has(ref)) this.subjects.set(ref, { kind, key });
		return ref;
	}

	/** The item key, with its subject and `items` row (none for the wildcard meta). */
	item(registry: string, meta: number): string {
		const key = itemKey(registry, meta);
		this.subject("item", key);
		if (meta !== WILDCARD_META && !this.items.has(key)) {
			const colon = registry.indexOf(":");
			this.items.set(key, {
				registry,
				meta,
				modId: colon > 0 ? registry.slice(0, colon) : null,
				inNei: false,
				neiIndex: null,
				maxStack: null,
				block: null,
				unlocalized: null,
			});
		}
		return key;
	}

	stack(key: string, item: string, nbt: string): void {
		if (!this.stacks.has(key)) this.stacks.set(key, { item, nbt });
		this.subject("stack", key);
	}

	choice(members: readonly { ref: string; amount: number | null }[]): string {
		const byRef = new Map(
			members.map((m) => [choiceMemberRef(m.ref, m.amount), m]),
		);
		const refs = [...byRef.keys()].sort(compareStrings);
		const key = choiceKey(refs);
		if (!this.choices.has(key))
			this.choices.set(
				key,
				refs.map((r) => byRef.get(r) as { ref: string; amount: number | null }),
			);
		this.subject("choice", key);
		return key;
	}

	addOre(ore: string, members: readonly { r: string; m: number }[]): void {
		this.subject("ore", ore);
		const set =
			this.oreMembers.get(ore) ??
			new Map<string, { registry: string; meta: number }>();
		for (const m of members)
			set.set(itemKey(m.r, m.m), { registry: m.r, meta: m.m });
		this.oreMembers.set(ore, set);
		this.oreIndex = null;
	}

	/** The ore whose members are exactly these item keys, when exactly one ore has that set. */
	private oreFor(itemKeys: readonly string[]): string | null {
		if (this.oreIndex === null) {
			this.oreIndex = new Map();
			for (const [ore, members] of this.oreMembers) {
				if (members.size === 0) continue;
				const id = [...members.keys()].sort().join("\n");
				this.oreIndex.set(id, [...(this.oreIndex.get(id) ?? []), ore]);
			}
		}
		const ores = this.oreIndex.get([...itemKeys].sort().join("\n"));
		return ores?.length === 1 ? (ores[0] ?? null) : null;
	}

	/** Whether a stack's NBT is identity: NEI lists the stack as its own entry, or the allowlist has its registry or item. */
	private nbtIsIdentity(
		registry: string,
		item: string,
		stack: string,
	): boolean {
		return (
			this.neiStacks.has(stack) ||
			NBT_IDENTITY_REGISTRIES.has(registry) ||
			NBT_IDENTITY_ITEMS.has(item)
		);
	}

	/**
	 * A stack as a subject: an item, an NBT-identity stack, or, for a wildcard input, the ore with exactly
	 * that member or else a one-member choice. Subjects are registered only once the result is known.
	 */
	resolveStack(s: raw.StackForm): Resolved {
		const nbt = nbtOf(s);
		if (s.m === WILDCARD_META) {
			const wildcard = itemKey(s.r, s.m);
			const ore = this.oreFor([wildcard]);
			if (ore !== null) return { kind: "ore", key: ore, amount: s.n, nbt };
			this.item(s.r, s.m);
			return {
				kind: "choice",
				key: this.choice([{ ref: subjectRef("item", wildcard), amount: null }]),
				amount: s.n,
				nbt,
			};
		}
		const item = this.item(s.r, s.m);
		if (nbt === null)
			return { kind: "item", key: item, amount: s.n, nbt: null };
		const key = stackKey(item, nbt);
		if (this.nbtIsIdentity(s.r, item, key)) {
			this.stack(key, item, nbt);
			return { kind: "stack", key, amount: s.n, nbt: null };
		}
		const seen = this.slotNbt.get(item) ?? new Set<string>();
		seen.add(nbt);
		this.slotNbt.set(item, seen);
		return { kind: "item", key: item, amount: s.n, nbt };
	}

	/**
	 * An item a quest names, registered as a subject: the item, or its stack when the NBT is identity (DESIGN §6.1);
	 * other NBT stays data. It adds no `items` row: the book names items as written, and a damaged tool named by
	 * its damage value is not the game's item (§6.1 keys damageable items at meta 0). `known` says whether the game
	 * data has the item. Unlike a recipe slot, the NBT is not counted for the allowlist candidates.
	 */
	namedItem(
		registry: string,
		meta: number,
		nbt: NbtCompound | undefined,
	): { ref: string; nbt: string | null; known: boolean } {
		const item = itemKey(registry, meta);
		const known = meta === WILDCARD_META || this.items.has(item);
		this.subject("item", item);
		const data =
			nbt === undefined || Object.keys(nbt).length === 0
				? null
				: canonicalNbt(nbt);
		if (data === null || meta === WILDCARD_META)
			return { ref: subjectRef("item", item), nbt: data, known };
		const key = stackKey(item, data);
		if (!this.nbtIsIdentity(registry, item, key))
			return { ref: subjectRef("item", item), nbt: data, known };
		this.stack(key, item, data);
		return { ref: subjectRef("stack", key), nbt: null, known };
	}

	/**
	 * A stack's subject computed without registering anything: the item, or the stack when its NBT is identity.
	 * `null` for the wildcard meta and for NBT that is data, which names no subject of its own.
	 */
	identify(s: raw.StackForm): { kind: "item" | "stack"; key: string } | null {
		if (s.m === WILDCARD_META) return null;
		const item = itemKey(s.r, s.m);
		const nbt = nbtOf(s);
		if (nbt === null) return { kind: "item", key: item };
		const key = stackKey(item, nbt);
		return this.nbtIsIdentity(s.r, item, key) ? { kind: "stack", key } : null;
	}

	/**
	 * A slot as gate G5 compares it (DESIGN §6.4), computed without registering anything: the refs of what can
	 * fill it and its amount, a zero-size stack counting as 1. An ore slot is its registered members, or the ore
	 * itself when the dictionary has none; an alternative list is its members.
	 */
	comparisonSlot(slot: raw.Slot): ComparisonSlot {
		const i = slot.i;
		const ref = (m: raw.StackForm | raw.FluidForm) => {
			const r = this.member(m);
			return subjectRef(r.kind, r.key);
		};
		let refs: string[];
		let amount: number;
		if ("f" in i) {
			refs = [subjectRef("fluid", i.f)];
			amount = i.l;
		} else if ("any" in i) {
			const members =
				i.ore === undefined ? undefined : this.oreMembers.get(i.ore);
			refs =
				i.ore === undefined
					? i.any.map(ref)
					: members === undefined || members.size === 0
						? [subjectRef("ore", i.ore)]
						: [...members.keys()].map((k) => subjectRef("item", k));
			amount = i.n;
		} else {
			refs = [ref(i)];
			amount = i.n;
		}
		return { refs, amount: amount === 0 ? 1 : amount };
	}

	/** A member of an alternative list: its subject, computed without registering it. A wildcard member stays `<registry>@32767`. */
	private member(m: raw.StackForm | raw.FluidForm): {
		kind: SubjectKind;
		key: string;
		amount: number;
		register: () => void;
	} {
		if ("f" in m)
			return {
				kind: "fluid",
				key: m.f,
				amount: m.l,
				register: () => this.subject("fluid", m.f),
			};
		const item = itemKey(m.r, m.m);
		const nbt = m.m === WILDCARD_META ? null : nbtOf(m);
		if (nbt !== null) {
			const key = stackKey(item, nbt);
			if (this.nbtIsIdentity(m.r, item, key)) {
				return {
					kind: "stack",
					key,
					amount: m.n,
					register: () => this.stack(key, this.item(m.r, m.m), nbt),
				};
			}
		}
		return {
			kind: "item",
			key: item,
			amount: m.n,
			register: () => this.item(m.r, m.m),
		};
	}

	resolve(ingredient: raw.Ingredient): Resolved {
		if ("f" in ingredient) {
			this.subject("fluid", ingredient.f);
			return {
				kind: "fluid",
				key: ingredient.f,
				amount: ingredient.l,
				nbt: null,
			};
		}
		if (!("any" in ingredient)) return this.resolveStack(ingredient);
		if (ingredient.ore !== undefined) {
			this.subject("ore", ingredient.ore);
			return {
				kind: "ore",
				key: ingredient.ore,
				amount: ingredient.n,
				nbt: null,
			};
		}
		const n = ingredient.n;
		const candidates = ingredient.any.map((m) => {
			const member = this.member(m);
			return { ...member, own: member.amount === n ? null : member.amount };
		});
		const members = [
			...new Map(
				candidates.map((m) => [
					choiceMemberRef(subjectRef(m.kind, m.key), m.own),
					m,
				]),
			).values(),
		];
		const only = members.length === 1 ? members[0] : undefined;
		if (only !== undefined) {
			only.register();
			return {
				kind: only.kind,
				key: only.key,
				amount: only.own ?? n,
				nbt: null,
			};
		}
		if (members.every((m) => m.kind === "item" && m.own === null)) {
			const ore = this.oreFor(members.map((m) => m.key));
			if (ore !== null) return { kind: "ore", key: ore, amount: n, nbt: null };
		}
		for (const m of members) m.register();
		return {
			kind: "choice",
			key: this.choice(
				members.map((m) => ({ ref: subjectRef(m.kind, m.key), amount: m.own })),
			),
			amount: n,
			nbt: null,
		};
	}

	/** One raw slot as a row. GT's zero-size stack becomes `amount = 1, consumed = 0`; chance 10000 is `null`. */
	slot(
		side: SlotSide,
		slot: number,
		s: raw.Slot,
		position: number | null = slot,
	): SlotRow {
		const r = this.resolve(s.i);
		const zeroSize = r.amount === 0;
		return {
			side,
			slot,
			kind: r.kind,
			key: r.key,
			amount: zeroSize ? 1 : r.amount,
			consumed: zeroSize ? false : (s.consumed ?? true),
			chance: s.chance === undefined || s.chance === 10000 ? null : s.chance,
			nbt: r.nbt,
			position,
		};
	}

	/** Slots in the game's array order: the slot number is the array index, and `null` positions stay empty. */
	orderedSlots(side: SlotSide, slots: readonly (raw.Slot | null)[]): SlotRow[] {
		return slots.flatMap((s, i) => (s === null ? [] : [this.slot(side, i, s)]));
	}

	/**
	 * Slots sorted by `(kind, key, amount, consumed, chance)` and renumbered from `first` (NEI pages, DESIGN §6.4).
	 * `positions` keeps each slot's index in the given list.
	 */
	sortedSlots(
		side: SlotSide,
		slots: readonly (raw.Slot | null)[],
		{ first = 0, positions = false } = {},
	): SlotRow[] {
		const rows = slots.flatMap((s, i) =>
			s === null ? [] : [this.slot(side, 0, s, positions ? i : null)],
		);
		rows.sort(
			(a, b) =>
				compareStrings(a.kind, b.kind) ||
				compareStrings(a.key, b.key) ||
				a.amount - b.amount ||
				Number(a.consumed) - Number(b.consumed) ||
				(a.chance ?? -1) - (b.chance ?? -1) ||
				compareStrings(a.nbt ?? "", b.nbt ?? "") ||
				(a.position ?? 0) - (b.position ?? 0),
		);
		return rows.map((row, i) => ({ ...row, slot: first + i }));
	}

	/** Adds a category; a second, different category under the same key is a collision (gate G2). */
	category(key: string, row: CategoryRow): void {
		this.subject("category", key);
		const existing = this.categories.get(key);
		if (existing === undefined) {
			this.categories.set(key, row);
		} else if (existing.native !== row.native) {
			this.collisions.categories.push(
				`${key}: ${existing.native} and ${row.native}`,
			);
			if (row.native < existing.native) this.categories.set(key, row);
		}
	}

	addMachine(category: string, ref: string, multiblock: boolean): void {
		const list = this.machines.get(category) ?? [];
		if (!list.some((m) => m.ref === ref))
			list.push({ ref, ordinal: list.length, multiblock });
		this.machines.set(category, list);
	}

	/**
	 * Adds a recipe under its content key. An exact duplicate raises `copies`; attributes that are not
	 * identity merge so that input order cannot change them. Equal keys with different content are collisions.
	 */
	addRecipe(fields: RecipeFields, slots: SlotRow[]): void {
		let eut = fields.eut ?? null;
		if (eut !== null && eut < 0) {
			eut = 0;
			this.clampedEut++;
		}
		const extra =
			fields.extra === undefined || Object.keys(fields.extra).length === 0
				? null
				: fields.extra;
		const ordered = [...slots].sort(compareSlots);
		const identity = recipeIdentity({
			category: fields.category,
			width: fields.width ?? null,
			height: fields.height ?? null,
			eut,
			ticks: fields.ticks ?? null,
			special: fields.special ?? null,
			extra,
			slots: ordered,
		});
		const { content } = identity;
		const key =
			fields.natural === undefined
				? identity.key
				: naturalKey(fields.category, fields.natural);
		const row: RecipeRow = {
			content,
			category: fields.category,
			natural: fields.natural ?? null,
			eut,
			ticks: fields.ticks ?? null,
			special: fields.special ?? null,
			width: fields.width ?? null,
			height: fields.height ?? null,
			extra: extra === null ? null : canonicalJson(extra),
			copies: 1,
			displayOnly: fields.displayOnly ?? false,
			hidden: fields.hidden ?? false,
			gtCategories: new Set(
				fields.gtCategory === undefined ? [] : [fields.gtCategory],
			),
			slots: ordered,
			drops: fields.drops ?? [],
		};
		const existing = this.recipes.get(key);
		if (existing === undefined) {
			this.recipes.set(key, row);
			return;
		}
		if (existing.content !== content) {
			this.collisions.recipes.push(key);
			if (content < existing.content) this.recipes.set(key, row);
			return;
		}
		existing.copies++;
		existing.displayOnly &&= row.displayOnly;
		existing.hidden &&= row.hidden;
		for (const name of row.gtCategories) existing.gtCategories.add(name);
		existing.slots.forEach((s, i) => {
			s.nbt = minNullable(s.nbt, row.slots[i]?.nbt ?? null);
			if (s.position !== row.slots[i]?.position) s.position = null;
		});
	}

	addName(ref: string, lang: string, name: string): void {
		const byLang = this.names.get(ref) ?? new Map<string, NameRow>();
		const existing = byLang.get(lang);
		if (existing === undefined || name < existing.name)
			byLang.set(lang, { name, source: "game" });
		this.names.set(ref, byLang);
	}

	/** Keeps the smallest of several records for one subject and language, so record order cannot change it. */
	addTooltip(ref: string, lang: string, row: TooltipRow): void {
		const byLang = this.tooltips.get(ref) ?? new Map<string, TooltipRow>();
		const existing = byLang.get(lang);
		if (existing === undefined || row.content < existing.content)
			byLang.set(lang, row);
		this.tooltips.set(ref, byLang);
	}

	/** Adds a structure; `false` when a different record already had its controller and tiers (the smallest is kept). */
	addStructure(row: StructureRow): boolean {
		const key = `${row.controller}\u0000${row.tiers}`;
		const existing = this.structures.get(key);
		if (existing === undefined) {
			this.structures.set(key, row);
			return true;
		}
		if (row.content < existing.content) this.structures.set(key, row);
		return existing.content === row.content;
	}

	addCarving(
		group: string,
		ore: string | null,
		members: readonly { r: string; m: number }[],
	): void {
		const row = this.carving.get(group) ?? { ore, members: new Set<string>() };
		if (ore !== null && (row.ore === null || ore < row.ore)) row.ore = ore;
		for (const m of members)
			row.members.add(subjectRef("item", this.item(m.r, m.m)));
		this.carving.set(group, row);
	}

	/** Adds a block under its item; the smallest of several records is kept. */
	addBlock(registry: string, meta: number, row: BlockRow): void {
		const ref = subjectRef("item", this.item(registry, meta));
		const existing = this.blocks.get(ref);
		if (existing === undefined || row.content < existing.content)
			this.blocks.set(ref, row);
	}
}
