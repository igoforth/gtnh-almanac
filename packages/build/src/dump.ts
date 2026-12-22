import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { canonicalJson, type Json } from "@gtnh-almanac/schema";

const ref = (alias: string) => `${alias}.kind || ':' || ${alias}.key`;

/**
 * The content tables in dump order, each row with integer ids replaced by `kind:key` and ordered by text
 * key (DESIGN §5.7). `dataset`, `search` and `collectors.ms` are left out.
 */
export const DUMP_TABLES: readonly { table: string; sql: string }[] = [
	{
		table: "mods",
		sql: "SELECT mod_id, name, version, on_server, on_client FROM mods ORDER BY mod_id",
	},
	{
		table: "collectors",
		sql: "SELECT side, collector, status, rows, notes FROM collectors ORDER BY side, collector",
	},
	{
		table: "subjects",
		sql: "SELECT kind, key FROM subjects ORDER BY kind, key",
	},
	{
		table: "items",
		sql: `SELECT ${ref("s")} AS subject, i.registry, i.meta, i.mod_id, i.in_nei, i.nei_index, i.max_stack, i.block, i.unlocalized
      FROM items i JOIN subjects s ON s.id = i.subject ORDER BY s.kind, s.key`,
	},
	{
		table: "stacks",
		sql: `SELECT ${ref("s")} AS subject, ${ref("it")} AS item, st.nbt
      FROM stacks st JOIN subjects s ON s.id = st.subject JOIN subjects it ON it.id = st.item ORDER BY s.kind, s.key`,
	},
	{
		table: "fluids",
		sql: `SELECT ${ref("s")} AS subject, f.mod_id, f.temperature, f.density, f.viscosity, f.luminosity, f.gaseous, f.color, f.unlocalized
      FROM fluids f JOIN subjects s ON s.id = f.subject ORDER BY s.kind, s.key`,
	},
	{
		table: "ore_members",
		sql: `SELECT ${ref("s")} AS ore, o.registry, o.meta
      FROM ore_members o JOIN subjects s ON s.id = o.ore ORDER BY s.key, o.registry, o.meta`,
	},
	{
		table: "choice_members",
		sql: `SELECT ${ref("s")} AS choice, c.ordinal, ${ref("m")} AS member, c.amount
      FROM choice_members c JOIN subjects s ON s.id = c.choice JOIN subjects m ON m.id = c.member ORDER BY s.key, c.ordinal`,
	},
	{
		table: "names",
		sql: `SELECT ${ref("s")} AS subject, n.lang, n.name, n.source
      FROM names n JOIN subjects s ON s.id = n.subject ORDER BY s.kind, s.key, n.lang`,
	},
	{
		table: "categories",
		sql: `SELECT ${ref("s")} AS subject, c.native, c.source, c.family, c.mod_id, c.handler_class, c.grid, c.read_mode, c.truncated, c.recipes
      FROM categories c JOIN subjects s ON s.id = c.subject ORDER BY s.key`,
	},
	{
		table: "category_machines",
		sql: `SELECT ${ref("c")} AS category, ${ref("m")} AS machine, cm.ordinal, cm.multiblock
      FROM category_machines cm JOIN subjects c ON c.id = cm.category JOIN subjects m ON m.id = cm.machine
      ORDER BY c.key, m.kind, m.key`,
	},
	{
		table: "recipes",
		sql: `SELECT r.key, ${ref("c")} AS category, r.natural, r.eut, r.ticks, r.special, r.width, r.height,
             r.copies, r.display_only, r.hidden, r.extra
      FROM recipes r JOIN subjects c ON c.id = r.category ORDER BY r.key`,
	},
	{
		table: "slots",
		sql: `SELECT r.key AS recipe, sl.side, sl.slot, ${ref("s")} AS subject, sl.amount, sl.consumed, sl.chance, sl.nbt, sl.position
      FROM slots sl JOIN recipes r ON r.id = sl.recipe JOIN subjects s ON s.id = sl.subject ORDER BY r.key, sl.side, sl.slot`,
	},
	{
		table: "gt_recipe_categories",
		sql: `SELECT r.key AS recipe, g.name
      FROM gt_recipe_categories g JOIN recipes r ON r.id = g.recipe ORDER BY r.key, g.name`,
	},
	{
		table: "tooltips",
		sql: `SELECT ${ref("s")} AS subject, t.lang, t.mode, t.lines
      FROM tooltips t JOIN subjects s ON s.id = t.subject ORDER BY s.kind, s.key, t.lang, t.mode`,
	},
	{
		table: "structures",
		sql: `SELECT ${ref("s")} AS controller, st.tiers, st.max_tier, st.size, st.origin, st.facing, st.palette, st.runs
      FROM structures st JOIN subjects s ON s.id = st.controller ORDER BY s.kind, s.key, st.tiers`,
	},
	{
		table: "carving_groups",
		sql: "SELECT grp, ore FROM carving_groups ORDER BY grp",
	},
	{
		table: "carving_members",
		sql: `SELECT cm.grp, ${ref("s")} AS subject
      FROM carving_members cm JOIN subjects s ON s.id = cm.subject ORDER BY cm.grp, s.kind, s.key`,
	},
	{
		table: "dimensions",
		sql: "SELECT dim, abbr, name, tier FROM dimensions ORDER BY dim",
	},
	{
		table: "ore_veins",
		sql: "SELECT vein, name, weight, size, density, min_y, max_y FROM ore_veins ORDER BY vein",
	},
	{
		table: "vein_members",
		sql: `SELECT v.vein, v.role, v.material, ${ref("s")} AS subject
      FROM vein_members v LEFT JOIN subjects s ON s.id = v.subject ORDER BY v.vein, v.role`,
	},
	{
		table: "vein_dimensions",
		sql: "SELECT vein, dim, min_y, max_y FROM vein_dimensions ORDER BY vein, dim",
	},
	{
		table: "small_ores",
		sql: "SELECT small, material, min_y, max_y, per_chunk FROM small_ores ORDER BY small",
	},
	{
		table: "small_ore_dimensions",
		sql: "SELECT small, dim FROM small_ore_dimensions ORDER BY small, dim",
	},
	{
		table: "small_ore_drops",
		sql: `SELECT d.small, ${ref("s")} AS subject
      FROM small_ore_drops d JOIN subjects s ON s.id = d.subject ORDER BY d.small, s.kind, s.key`,
	},
	{
		table: "underground_fluids",
		sql: `SELECT u.dim, ${ref("s")} AS fluid, u.chance, u.min_amount, u.max_amount
      FROM underground_fluids u JOIN subjects s ON s.id = u.fluid ORDER BY u.dim, s.key`,
	},
	{
		table: "mob_drops",
		sql: `SELECT r.key AS recipe, d.slot, d.type, d.looting, d.player_only, d.variable, d.enchant, d.damages, d.conditions
      FROM mob_drops d JOIN recipes r ON r.id = d.recipe ORDER BY r.key, d.slot`,
	},
	{
		table: "overclock_profiles",
		sql: `SELECT ${ref("s")} AS category, p.profile
      FROM overclock_profiles p JOIN subjects s ON s.id = p.category ORDER BY s.key`,
	},
	{
		table: "overclocks",
		sql: `SELECT profile, eut, ticks, heat, coil, tier, out_ticks, out_eut
      FROM overclocks ORDER BY profile, eut, ticks, heat, coil, tier`,
	},
	{
		table: "blocks",
		sql: `SELECT ${ref("s")} AS subject, b.color, b.color_top, b.light, b.falls, b.texture, b.texture_top
      FROM blocks b JOIN subjects s ON s.id = b.subject ORDER BY s.kind, s.key`,
	},
	{
		table: "quest_lines",
		sql: `SELECT l.line, l.ordinal, l.visibility, ${ref("s")} AS icon
      FROM quest_lines l LEFT JOIN subjects s ON s.id = l.icon ORDER BY l.line`,
	},
	{
		table: "quest_line_text",
		sql: "SELECT line, lang, title, description, source FROM quest_line_text ORDER BY line, lang",
	},
	{
		table: "quest_line_members",
		sql: "SELECT line, quest, ordinal, x, y FROM quest_line_members ORDER BY line, quest",
	},
	{
		table: "quests",
		sql: `SELECT q.quest, q.main, q.visibility, q.logic, q.task_logic, q.repeat, q.auto_claim, ${ref("s")} AS icon
      FROM quests q LEFT JOIN subjects s ON s.id = q.icon ORDER BY q.quest`,
	},
	{
		table: "quest_text",
		sql: "SELECT quest, lang, title, description, source FROM quest_text ORDER BY quest, lang",
	},
	{
		table: "quest_prerequisites",
		sql: "SELECT quest, ordinal, prerequisite FROM quest_prerequisites ORDER BY quest, ordinal",
	},
	{
		table: "quest_tasks",
		sql: `SELECT quest, task, type, consume, any_one, ignore_nbt, allow, target, count, range, location
      FROM quest_tasks ORDER BY quest, task`,
	},
	{
		table: "quest_task_items",
		sql: `SELECT i.quest, i.task, i.slot, ${ref("s")} AS subject, i.amount, i.ore, i.nbt
      FROM quest_task_items i JOIN subjects s ON s.id = i.subject ORDER BY i.quest, i.task, i.slot`,
	},
	{
		table: "quest_rewards",
		sql: "SELECT quest, reward, type, completes, amount, levels FROM quest_rewards ORDER BY quest, reward",
	},
	{
		table: "quest_reward_items",
		sql: `SELECT i.quest, i.reward, i.slot, ${ref("s")} AS subject, i.amount, i.ore, i.nbt
      FROM quest_reward_items i JOIN subjects s ON s.id = i.subject ORDER BY i.quest, i.reward, i.slot`,
	},
	{
		table: "guide_pages",
		sql: `SELECT book, path, lang, title, parent, position, icon, items, quests, categories, author, date, markdown, source
      FROM guide_pages ORDER BY book, path, lang`,
	},
];

/**
 * `images.sqlite`'s content tables in dump order (DESIGN §5.7): image sha256s, icons, gaps and block
 * textures. The PNG bytes enter through their sha256.
 */
export const IMAGE_DUMP_TABLES: readonly { table: string; sql: string }[] = [
	{ table: "images", sql: "SELECT sha256 FROM images ORDER BY sha256" },
	{
		table: "icons",
		sql: "SELECT kind, key, image FROM icons ORDER BY kind, key",
	},
	{
		table: "icon_gaps",
		sql: "SELECT kind, key, reason FROM icon_gaps ORDER BY kind, key",
	},
	{
		table: "block_textures",
		sql: "SELECT texture, image, frames FROM block_textures ORDER BY texture",
	},
];

/** The dump tables of whichever database this is: `images.sqlite` has an `icons` table, `data.sqlite` does not. */
export function dumpTables(db: DatabaseSync) {
	const images = db
		.prepare(
			"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'icons'",
		)
		.get();
	return images === undefined ? DUMP_TABLES : IMAGE_DUMP_TABLES;
}

/** Canonical dump lines `[table, ...values]` of `data.sqlite` or `images.sqlite`, optionally for one table only. */
export function* dumpLines(
	db: DatabaseSync,
	table?: string,
): Generator<string> {
	const all = dumpTables(db);
	const tables =
		table === undefined ? all : all.filter((t) => t.table === table);
	if (tables.length === 0)
		throw new Error(
			`no content table ${table}; tables: ${all.map((t) => t.table).join(", ")}`,
		);
	for (const t of tables) {
		const statement = db.prepare(t.sql);
		statement.setReturnArrays(true);
		for (const row of statement.iterate() as Iterable<SQLInputValue[]>) {
			yield canonicalJson([t.table, ...(row as Json[])]);
		}
	}
}

export interface ContentHashes {
	/** `content_hash`: the sha256 of the canonical dump, one line per row (DESIGN §5.7). */
	total: string;
	/** The same over each table's lines alone, so two builds that differ can be compared table by table. */
	tables: Record<string, string>;
}

export function contentHashes(db: DatabaseSync): ContentHashes {
	const total = createHash("sha256");
	const tables: Record<string, string> = {};
	for (const { table } of dumpTables(db)) {
		const hash = createHash("sha256");
		for (const line of dumpLines(db, table)) {
			total.update(`${line}\n`, "utf8");
			hash.update(`${line}\n`, "utf8");
		}
		tables[table] = hash.digest("hex");
	}
	return { total: total.digest("hex"), tables };
}
