import type { HandlerRow } from "./contract.ts";
import { type WrittenFile, writeJson } from "./files.ts";
import type { Forms } from "./forms.ts";
import { FAMILIES_ON_NEI_PAGES, type Source } from "./source.ts";

/**
 * The NEI pages that draw the registry crafting and furnace families (`packages/build/src/sources.ts`
 * `REGISTRY_NEI_HANDLERS`). alu keys non-GregTech pages by class name, so these classes are the keys the
 * brain already knows for them.
 */
export const REGISTRY_PAGES = {
	shaped: "codechicken.nei.recipe.ShapedRecipeHandler",
	shapeless: "codechicken.nei.recipe.ShapelessRecipeHandler",
	smelting: "codechicken.nei.recipe.FurnaceRecipeHandler",
} as const;

/** How a page's input slots get their crafting-grid position `g`. */
export type GridRule =
	/** Registry shaped crafting: from the slot number over the recipe's width. */
	| "shape"
	/** An NEI grid page that draws shaped recipes: slot numbers 0–8 are grid positions. */
	| "slots"
	/** Shapeless or not a grid: no `g`. */
	| null;

export interface Handler {
	/** The page's row in `handlers.json`; `recipes` is counted while `recipes.jsonl` is written. */
	row: HandlerRow;
	grid: GridRule;
}

interface CategoryRow {
	subject: number;
	key: string;
	native: string;
	source: "registry" | "nei";
	family: string;
	mod_id: string | null;
	handler_class: string | null;
	grid: number;
	read_mode: "registry" | "all" | "per-item";
	truncated: number;
}

/**
 * The recipe pages (`handlers.json`), keyed by alu's rule (`NeiExport.page`): a GregTech page by its recipe
 * category name, every other page by its handler class, and a key taken already gets `#2`, `#3`, … in page
 * order. Here GregTech's category is the recipe map (`categories.native`), crafting splits into NEI's shaped
 * and shapeless pages, and the page order is the categories' key order.
 */
export class HandlerTable {
	readonly handlers: Handler[] = [];
	private readonly byCategory = new Map<
		number,
		{ shaped: Handler; shapeless?: Handler }
	>();

	constructor(src: Source, forms: Forms) {
		const categories = src.data
			.prepare(
				`SELECT c.subject, s.key, c.native, c.source, c.family, c.mod_id, c.handler_class, c.grid,
				        c.read_mode, c.truncated
				 FROM categories c JOIN subjects s ON s.id = c.subject
				 WHERE c.family NOT IN ${FAMILIES_ON_NEI_PAGES} ORDER BY s.key`,
			)
			.all() as unknown as CategoryRow[];
		const modNames = new Map(
			(
				src.data.prepare("SELECT mod_id, name FROM mods").all() as {
					mod_id: string;
					name: string;
				}[]
			).map((m) => [m.mod_id, m.name]),
		);
		const machines = new Map<number, number[]>();
		for (const row of src.data
			.prepare(
				"SELECT category, machine FROM category_machines ORDER BY category, ordinal",
			)
			.iterate() as Iterable<{ category: number; machine: number }>) {
			const list = machines.get(row.category);
			if (list === undefined) machines.set(row.category, [row.machine]);
			else list.push(row.machine);
		}

		const taken = new Set<string>();
		const add = (
			c: CategoryRow,
			base: string,
			read: HandlerRow["read"],
			grid: GridRule,
			className: string | null,
		): Handler => {
			let key = base;
			for (let i = 2; taken.has(key); i++) key = `${base}#${i}`;
			taken.add(key);
			const name = src.name(c.subject);
			const listed = (machines.get(c.subject) ?? []).flatMap((m) => {
				const form = forms.stack(m);
				return form === null ? [] : [form];
			});
			// alu's field order: key, name, mod, class, machines, grid, recipes, read.
			const row: HandlerRow = {
				key,
				...(name === undefined ? {} : { name }),
				...(c.mod_id === null
					? {}
					: { mod: modNames.get(c.mod_id) ?? c.mod_id }),
				...(className === null ? {} : { class: className }),
				...(listed.length > 0 ? { machines: listed } : {}),
				...(c.grid === 1 ? { grid: true as const } : {}),
				recipes: 0,
				read,
			};
			const handler = { row, grid };
			this.handlers.push(handler);
			return handler;
		};

		for (const c of categories) {
			if (c.source === "nei") {
				const className = c.handler_class ?? c.native;
				const read =
					c.read_mode === "per-item"
						? c.truncated === 1
							? "per item, cut short"
							: "per item"
						: "all";
				// alu writes g only on ShapedRecipeHandler pages; the database keeps no shape per NEI page, so a
				// shapeless one is told by its class name.
				const grid: GridRule =
					c.grid === 1 && !/shapeless/i.test(className) ? "slots" : null;
				this.byCategory.set(c.subject, {
					shaped: add(c, className, read, grid, className),
				});
			} else if (c.family === "gregtech") {
				this.byCategory.set(c.subject, {
					shaped: add(c, c.native, "gregtech", null, null),
				});
			} else if (c.family === "crafting") {
				const shaped = add(
					c,
					REGISTRY_PAGES.shaped,
					"all",
					"shape",
					REGISTRY_PAGES.shaped,
				);
				const shapeless = add(
					c,
					REGISTRY_PAGES.shapeless,
					"all",
					null,
					REGISTRY_PAGES.shapeless,
				);
				this.byCategory.set(c.subject, { shaped, shapeless });
			} else if (c.family === "smelting") {
				this.byCategory.set(c.subject, {
					shaped: add(
						c,
						REGISTRY_PAGES.smelting,
						"all",
						null,
						REGISTRY_PAGES.smelting,
					),
				});
			} else {
				// A registry family alu reads from an NEI page this database does not keep: its category id.
				this.byCategory.set(c.subject, {
					shaped: add(c, c.native, "all", null, null),
				});
			}
		}
	}

	/** The page a recipe belongs to; crafting splits by shape (a shaped recipe has a width). */
	forRecipe(category: number, width: number | null): Handler {
		const entry = this.byCategory.get(category);
		if (entry === undefined) throw new Error(`no category ${category}`);
		return width === null && entry.shapeless !== undefined
			? entry.shapeless
			: entry.shaped;
	}

	write(outDir: string): WrittenFile {
		return writeJson(
			outDir,
			"handlers.json",
			this.handlers.map((h) => h.row),
			this.handlers.length,
		);
	}
}
