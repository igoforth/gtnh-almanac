import {
	canonicalJson,
	canonicalNbt,
	choiceKey,
	choiceMemberRef,
	compareSlots,
	compareStrings,
	itemKey,
	type Json,
	type KeySlot,
	NBT_IDENTITY_REGISTRIES,
	type raw,
	recipeIdentity,
	type SlotSide,
	type SubjectKind,
	stackKey,
	subjectRef,
	WILDCARD_META,
} from "@gtnh-almanac/schema";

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
}

export interface RecipeRow {
	content: string;
	category: string;
	eut: number | null;
	ticks: number | null;
	special: number | null;
	width: number | null;
	height: number | null;
	extra: string | null;
	copies: number;
	displayOnly: boolean;
	hidden: boolean;
	slots: SlotRow[];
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
	eut?: number | undefined;
	ticks?: number | undefined;
	special?: number | undefined;
	width?: number | undefined;
	height?: number | undefined;
	extra?: { [key: string]: Json } | undefined;
	displayOnly?: boolean | undefined;
	hidden?: boolean | undefined;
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

	/** Whether a stack's NBT is identity: NEI lists the stack as its own entry, or its registry is on the allowlist. */
	private nbtIsIdentity(registry: string, stack: string): boolean {
		return this.neiStacks.has(stack) || NBT_IDENTITY_REGISTRIES.has(registry);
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
		if (this.nbtIsIdentity(s.r, key)) {
			this.stack(key, item, nbt);
			return { kind: "stack", key, amount: s.n, nbt: null };
		}
		const seen = this.slotNbt.get(item) ?? new Set<string>();
		seen.add(nbt);
		this.slotNbt.set(item, seen);
		return { kind: "item", key: item, amount: s.n, nbt };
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
			if (this.nbtIsIdentity(m.r, key)) {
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
	slot(side: SlotSide, slot: number, s: raw.Slot): SlotRow {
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
		};
	}

	/** Slots in the game's array order: the slot number is the array index, and `null` positions stay empty. */
	orderedSlots(side: SlotSide, slots: readonly (raw.Slot | null)[]): SlotRow[] {
		return slots.flatMap((s, i) => (s === null ? [] : [this.slot(side, i, s)]));
	}

	/** Slots sorted by `(kind, key, amount, consumed, chance)` and renumbered from `first` (NEI pages, DESIGN §6.4). */
	sortedSlots(
		side: SlotSide,
		slots: readonly (raw.Slot | null)[],
		first = 0,
	): SlotRow[] {
		const rows = slots.flatMap((s) =>
			s === null ? [] : [this.slot(side, 0, s)],
		);
		rows.sort(
			(a, b) =>
				compareStrings(a.kind, b.kind) ||
				compareStrings(a.key, b.key) ||
				a.amount - b.amount ||
				Number(a.consumed) - Number(b.consumed) ||
				(a.chance ?? -1) - (b.chance ?? -1) ||
				compareStrings(a.nbt ?? "", b.nbt ?? ""),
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
		const { content, key } = recipeIdentity({
			category: fields.category,
			width: fields.width ?? null,
			height: fields.height ?? null,
			eut,
			ticks: fields.ticks ?? null,
			special: fields.special ?? null,
			extra,
			slots: ordered,
		});
		const row: RecipeRow = {
			content,
			category: fields.category,
			eut,
			ticks: fields.ticks ?? null,
			special: fields.special ?? null,
			width: fields.width ?? null,
			height: fields.height ?? null,
			extra: extra === null ? null : canonicalJson(extra),
			copies: 1,
			displayOnly: fields.displayOnly ?? false,
			hidden: fields.hidden ?? false,
			slots: ordered,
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
		existing.slots.forEach((s, i) => {
			s.nbt = minNullable(s.nbt, row.slots[i]?.nbt ?? null);
		});
	}

	addName(ref: string, lang: string, name: string): void {
		const byLang = this.names.get(ref) ?? new Map<string, NameRow>();
		const existing = byLang.get(lang);
		if (existing === undefined || name < existing.name)
			byLang.set(lang, { name, source: "game" });
		this.names.set(ref, byLang);
	}
}
