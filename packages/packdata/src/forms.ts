import { compareStrings } from "@gtnh-almanac/schema";
import type { Machine } from "./contract.ts";
import type { ItemTable } from "./items.ts";
import { parseItemKey, type Source } from "./source.ts";

export type Pair = [string, number];

/** A choice member as `choice_members` stores it: the subject, and its own amount when it differs from the slot's. */
export interface ChoiceMember {
	subject: number;
	amount: number | null;
}

/**
 * Subjects in the shapes packdata writes them: items and NBT stacks as `{id, meta, name?}`, ore names and
 * choices as `any` pairs, fluids with their display name. `name` on a stack is written only when it differs
 * from what `items.jsonl` calls its item, as alu's `NeiExport.stack` does.
 */
export class Forms {
	private readonly src: Source;
	private readonly items: ItemTable;
	private readonly stackItem = new Map<number, number>();
	private readonly orePairs = new Map<number, Pair[]>();
	private readonly choices = new Map<number, ChoiceMember[]>();

	constructor(src: Source, items: ItemTable) {
		this.src = src;
		this.items = items;
		for (const row of src.data
			.prepare("SELECT subject, item FROM stacks")
			.iterate() as Iterable<{ subject: number; item: number }>)
			this.stackItem.set(row.subject, row.item);
		const members = new Map<number, Pair[]>();
		for (const row of src.data
			.prepare("SELECT ore, registry, meta FROM ore_members")
			.iterate() as Iterable<{ ore: number; registry: string; meta: number }>) {
			const list = members.get(row.ore);
			if (list === undefined) members.set(row.ore, [[row.registry, row.meta]]);
			else list.push([row.registry, row.meta]);
		}
		for (const [ore, list] of members)
			this.orePairs.set(ore, list.sort(this.byLine));
		for (const row of src.data
			.prepare(
				"SELECT choice, member, amount FROM choice_members ORDER BY choice, ordinal",
			)
			.iterate() as Iterable<{
			choice: number;
			member: number;
			amount: number | null;
		}>) {
			const list = this.choices.get(row.choice);
			const member = { subject: row.member, amount: row.amount };
			if (list === undefined) this.choices.set(row.choice, [member]);
			else list.push(member);
		}
	}

	/** NEI's item list order where an item has a line, then registry name and meta. */
	readonly byLine = (a: Pair, b: Pair): number => {
		const la =
			this.items.lineOf.get(`${a[0]}@${a[1]}`) ?? Number.MAX_SAFE_INTEGER;
		const lb =
			this.items.lineOf.get(`${b[0]}@${b[1]}`) ?? Number.MAX_SAFE_INTEGER;
		return la - lb || compareStrings(a[0], b[0]) || a[1] - b[1];
	};

	/** The registry name and meta of an item or stack subject; `null` for any other kind. */
	pair(subject: number): Pair | null {
		const s = this.src.subject(subject);
		if (s.kind === "item") {
			const { registry, meta } = parseItemKey(s.key);
			return [registry, meta];
		}
		if (s.kind === "stack") {
			const item = this.stackItem.get(subject);
			return item === undefined ? null : this.pair(item);
		}
		return null;
	}

	/** An item or stack subject as `{id, meta, name?}`; `null` for any other kind. */
	stack(subject: number): Machine | null {
		const pair = this.pair(subject);
		if (pair === null) return null;
		const [id, meta] = pair;
		const out: Machine = { id, meta };
		if (this.src.subject(subject).kind === "stack") {
			const name = this.src.name(subject);
			const line = this.items.lineOf.get(`${id}@${meta}`);
			const listed =
				line === undefined ? undefined : this.items.lines[line]?.row.name;
			if (name !== undefined && name !== listed) out.name = name;
		}
		return out;
	}

	/** The registered members of an ore name, uncapped, in item-list order. */
	ore(subject: number): Pair[] {
		return this.orePairs.get(subject) ?? [];
	}

	/** A choice's members in their stored order. */
	choice(subject: number): ChoiceMember[] {
		return this.choices.get(subject) ?? [];
	}

	/** A fluid's display name; its registry name when no language names it. */
	fluidName(subject: number): string {
		return this.src.name(subject) ?? this.src.subject(subject).key;
	}
}
