import { readFile, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import {
	CHANGES_DDL,
	canonicalJson,
	compareStrings,
	familyKey,
	h16,
	type SlotSide,
	type SubjectKind,
} from "@gtnh-almanac/schema";

export interface RecipeKeys {
	key: string;
	category: string;
	family: string;
	/** For an entry keyed by its game name: a hash of its content, which can change under the same key. */
	content?: string;
}

/** What `keys.jsonl.zst` holds: enough to compute changes without the databases (DESIGN §5.4a). */
export interface BuildKeys {
	recipes: RecipeKeys[];
	items: string[];
}

/** Recipe, category and family keys, and item keys, read from a built `data.sqlite`. */
export function collectKeys(db: DatabaseSync): BuildKeys {
	const slots = new Map<
		string,
		{
			category: string;
			refs: { side: SlotSide; kind: SubjectKind; key: string }[];
		}
	>();
	const rows = db
		.prepare(
			`SELECT r.key AS recipe, c.key AS category, sl.side, s.kind, s.key
       FROM recipes r JOIN subjects c ON c.id = r.category
       LEFT JOIN slots sl ON sl.recipe = r.id LEFT JOIN subjects s ON s.id = sl.subject
       ORDER BY r.key, sl.side, sl.slot`,
		)
		.all() as {
		recipe: string;
		category: string;
		side: SlotSide | null;
		kind: SubjectKind | null;
		key: string | null;
	}[];
	for (const row of rows) {
		const entry = slots.get(row.recipe) ?? { category: row.category, refs: [] };
		if (row.side !== null && row.kind !== null && row.key !== null)
			entry.refs.push({ side: row.side, kind: row.kind, key: row.key });
		slots.set(row.recipe, entry);
	}
	const contents = naturalContents(db);
	const recipes = [...slots].map(([key, e]) => {
		const content = contents.get(key);
		return {
			key,
			category: e.category,
			family: familyKey(e.category, e.refs),
			...(content === undefined ? {} : { content }),
		};
	});
	const items = (
		db
			.prepare(
				"SELECT s.key FROM items i JOIN subjects s ON s.id = i.subject ORDER BY s.key",
			)
			.all() as { key: string }[]
	).map((r) => r.key);
	return { recipes, items };
}

/** The content hash of every recipe keyed by its game name (DESIGN §6.5). */
function naturalContents(db: DatabaseSync): Map<string, string> {
	const rows = db
		.prepare(
			`SELECT r.key, json_array(r.eut, r.ticks, r.extra,
         (SELECT json_group_array(json_array(x.side, x.slot, x.kind, x.key, x.amount, x.consumed, x.chance, x.nbt))
          FROM (SELECT sl.*, s.kind, s.key FROM slots sl JOIN subjects s ON s.id = sl.subject
                WHERE sl.recipe = r.id ORDER BY sl.side, sl.slot) x),
         (SELECT json_group_array(json_array(d.type, d.looting, d.player_only, d.variable, d.enchant, d.damages, d.conditions))
          FROM (SELECT * FROM mob_drops WHERE recipe = r.id ORDER BY slot) d)) AS content
       FROM recipes r WHERE r.natural IS NOT NULL ORDER BY r.key`,
		)
		.all() as { key: string; content: string }[];
	return new Map(rows.map((r) => [r.key, h16(r.content)]));
}

/** `keys.jsonl.zst`: canonical JSON arrays `["recipe", key, category, family]` (plus a content hash for a natural key) and `["item", key]`, sorted. */
export function serializeKeys(keys: BuildKeys): Buffer {
	const lines = [
		...[...keys.recipes]
			.sort((a, b) => compareStrings(a.key, b.key))
			.map((r) =>
				canonicalJson([
					"recipe",
					r.key,
					r.category,
					r.family,
					...(r.content === undefined ? [] : [r.content]),
				]),
			),
		...[...keys.items].sort().map((k) => canonicalJson(["item", k])),
	];
	return zstdCompressSync(Buffer.from(`${lines.join("\n")}\n`, "utf8"));
}

export function parseKeys(compressed: Buffer): BuildKeys {
	const keys: BuildKeys = { recipes: [], items: [] };
	for (const line of zstdDecompressSync(compressed)
		.toString("utf8")
		.split("\n")) {
		if (line === "") continue;
		const value = JSON.parse(line) as string[];
		if (value[0] === "recipe" && (value.length === 4 || value.length === 5)) {
			keys.recipes.push({
				key: value[1] as string,
				category: value[2] as string,
				family: value[3] as string,
				...(value[4] === undefined ? {} : { content: value[4] }),
			});
		} else if (value[0] === "item" && value.length === 2) {
			keys.items.push(value[1] as string);
		} else {
			throw new Error(`keys file: unexpected line ${line}`);
		}
	}
	return keys;
}

export const readKeys = async (path: string) => parseKeys(await readFile(path));
export const writeKeys = (path: string, keys: BuildKeys) =>
	writeFile(path, serializeKeys(keys));

export interface RecipeChange {
	change: "added" | "removed" | "changed";
	category: string;
	key: string | null;
	previousKey: string | null;
}

export interface Changes {
	recipes: RecipeChange[];
	items: { change: "added" | "removed"; item: string }[];
}

/**
 * Release R against its predecessor (DESIGN §6.7). An unchanged recipe does not appear. A recipe
 * under one natural key is `changed` when its content differs. A removed and an
 * added recipe pair as `changed` when they share a family key that is unique on both sides.
 */
export function computeChanges(
	previous: BuildKeys,
	current: BuildKeys,
): Changes {
	const before = new Map(previous.recipes.map((r) => [r.key, r]));
	const after = new Map(current.recipes.map((r) => [r.key, r]));
	const families = (recipes: readonly RecipeKeys[]) => {
		const map = new Map<string, RecipeKeys[]>();
		for (const r of recipes)
			map.set(r.family, [...(map.get(r.family) ?? []), r]);
		return map;
	};
	const familiesBefore = families(previous.recipes);
	const familiesAfter = families(current.recipes);

	const recipes: RecipeChange[] = [];
	const paired = new Set<string>();
	for (const r of previous.recipes) {
		const same = after.get(r.key);
		if (same !== undefined) {
			if (r.content !== same.content)
				recipes.push({
					change: "changed",
					category: r.category,
					key: r.key,
					previousKey: r.key,
				});
			continue;
		}
		const was = familiesBefore.get(r.family);
		const now = familiesAfter.get(r.family);
		const successor = now?.[0];
		if (
			was?.length === 1 &&
			now?.length === 1 &&
			successor !== undefined &&
			!before.has(successor.key)
		) {
			recipes.push({
				change: "changed",
				category: r.category,
				key: successor.key,
				previousKey: r.key,
			});
			paired.add(successor.key);
		} else {
			recipes.push({
				change: "removed",
				category: r.category,
				key: null,
				previousKey: r.key,
			});
		}
	}
	for (const r of current.recipes) {
		if (!before.has(r.key) && !paired.has(r.key))
			recipes.push({
				change: "added",
				category: r.category,
				key: r.key,
				previousKey: null,
			});
	}
	const order = (r: RecipeChange) =>
		`${r.category}\u0000${r.change}\u0000${r.key ?? ""}\u0000${r.previousKey ?? ""}`;
	recipes.sort((a, b) => compareStrings(order(a), order(b)));

	const itemsBefore = new Set(previous.items);
	const itemsAfter = new Set(current.items);
	const items = [
		...current.items
			.filter((k) => !itemsBefore.has(k))
			.map((item) => ({ change: "added" as const, item })),
		...previous.items
			.filter((k) => !itemsAfter.has(k))
			.map((item) => ({ change: "removed" as const, item })),
	].sort((a, b) => compareStrings(a.item, b.item));
	return { recipes, items };
}

/** Writes `changes.sqlite` with its `dataset` rows (release, build_key, previous_release, previous_build_key). */
export async function writeChanges(
	path: string,
	dataset: ReadonlyMap<string, string>,
	changes: Changes,
): Promise<void> {
	const db = new DatabaseSync(":memory:");
	db.exec(CHANGES_DDL);
	db.exec("BEGIN");
	const d = db.prepare("INSERT INTO dataset VALUES (?, ?)");
	for (const [key, value] of [...dataset].sort(([a], [b]) =>
		compareStrings(a, b),
	))
		d.run(key, value);
	const r = db.prepare("INSERT INTO recipe_changes VALUES (?, ?, ?, ?)");
	for (const c of changes.recipes)
		r.run(c.change, c.category, c.key, c.previousKey);
	const i = db.prepare("INSERT INTO item_changes VALUES (?, ?)");
	for (const c of changes.items) i.run(c.change, c.item);
	db.exec("COMMIT");
	await rm(path, { force: true });
	db.prepare("VACUUM INTO ?").run(path);
	db.close();
}
