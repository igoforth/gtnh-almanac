/** `PRAGMA application_id`: ASCII `GTNH`. */
export const APPLICATION_ID = 1196707400;
/** `PRAGMA user_version`; a breaking change bumps it (DESIGN §5.6). */
export const SCHEMA_VERSION = 1;

const header = `PRAGMA application_id = ${APPLICATION_ID};\nPRAGMA user_version = ${SCHEMA_VERSION};\n`;

/** `data.sqlite` (DESIGN §5.2 and §5.5). Single-quoted string literals only: `node:sqlite` runs with DQS off. */
export const DATA_DDL = `${header}
CREATE TABLE dataset (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;

CREATE TABLE mods (
  mod_id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT NOT NULL,
  on_server INTEGER NOT NULL, on_client INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE collectors (
  side TEXT NOT NULL CHECK (side IN ('server', 'client', 'static')),
  collector TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('complete', 'partial', 'failed', 'absent')),
  rows INTEGER NOT NULL, ms INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(notes)),
  PRIMARY KEY (side, collector)
) STRICT, WITHOUT ROWID;

CREATE TABLE subjects (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('item', 'stack', 'fluid', 'ore', 'choice', 'category')),
  key TEXT NOT NULL,
  UNIQUE (kind, key)
) STRICT;

CREATE TABLE items (
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  registry TEXT NOT NULL, meta INTEGER NOT NULL, mod_id TEXT,
  in_nei INTEGER NOT NULL, nei_index INTEGER,
  max_stack INTEGER, block INTEGER,
  unlocalized TEXT
) STRICT;

CREATE TABLE stacks (
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  item INTEGER NOT NULL REFERENCES subjects (id),
  nbt TEXT NOT NULL CHECK (json_valid(nbt))
) STRICT;

CREATE TABLE fluids (
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  mod_id TEXT, temperature INTEGER, density INTEGER, viscosity INTEGER,
  luminosity INTEGER, gaseous INTEGER NOT NULL, color INTEGER,
  unlocalized TEXT
) STRICT;

CREATE TABLE ore_members (
  ore INTEGER NOT NULL REFERENCES subjects (id),
  registry TEXT NOT NULL, meta INTEGER NOT NULL,
  PRIMARY KEY (ore, registry, meta)
) STRICT, WITHOUT ROWID;

CREATE TABLE choice_members (
  choice INTEGER NOT NULL REFERENCES subjects (id),
  ordinal INTEGER NOT NULL,
  member INTEGER NOT NULL REFERENCES subjects (id),
  amount INTEGER,                                      -- the member's own amount; NULL: the slot's amount
  PRIMARY KEY (choice, ordinal)
) STRICT, WITHOUT ROWID;

CREATE TABLE names (
  subject INTEGER NOT NULL REFERENCES subjects (id),
  lang TEXT NOT NULL, name TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('game', 'translations', 'mod-lang', 'gregtech-lang')),
  PRIMARY KEY (subject, lang)
) STRICT, WITHOUT ROWID;

CREATE TABLE categories (
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  native TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('registry', 'nei')),
  family TEXT NOT NULL,
  mod_id TEXT, handler_class TEXT,
  grid INTEGER NOT NULL DEFAULT 0,
  read_mode TEXT NOT NULL CHECK (read_mode IN ('registry', 'all', 'per-item')),
  truncated INTEGER NOT NULL DEFAULT 0,
  recipes INTEGER NOT NULL
) STRICT;

CREATE TABLE category_machines (
  category INTEGER NOT NULL REFERENCES categories (subject),
  machine INTEGER NOT NULL REFERENCES subjects (id),
  ordinal INTEGER NOT NULL, multiblock INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (category, machine)
) STRICT, WITHOUT ROWID;

CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  category INTEGER NOT NULL REFERENCES categories (subject),
  natural TEXT,
  eut INTEGER, ticks INTEGER, special INTEGER,
  width INTEGER, height INTEGER,
  copies INTEGER NOT NULL DEFAULT 1,
  display_only INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  extra TEXT CHECK (extra IS NULL OR json_valid(extra))
) STRICT;

CREATE TABLE slots (
  recipe INTEGER NOT NULL REFERENCES recipes (id),
  side TEXT NOT NULL CHECK (side IN ('in', 'out', 'other')),
  slot INTEGER NOT NULL,
  subject INTEGER NOT NULL REFERENCES subjects (id),
  amount INTEGER NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 1 CHECK (consumed IN (0, 1)),
  chance INTEGER CHECK (chance BETWEEN 0 AND 9999),
  nbt TEXT CHECK (nbt IS NULL OR json_valid(nbt)),
  position INTEGER,                                     -- index in the game's own list; NULL when that order is unknown or changes between launches
  PRIMARY KEY (recipe, side, slot)
) STRICT, WITHOUT ROWID;

CREATE TABLE gt_recipe_categories (                     -- GregTech's RecipeCategory: NEI's handler name for the recipe
  recipe INTEGER NOT NULL REFERENCES recipes (id),
  name TEXT NOT NULL,                                   -- the recipe map's name unless GregTech gives the recipe its own page; merged copies keep each name
  PRIMARY KEY (recipe, name)
) STRICT, WITHOUT ROWID;

-- M5 (DESIGN §5.3): client and Chisel data. Additive, so user_version stays.
CREATE TABLE tooltips (
  subject INTEGER NOT NULL REFERENCES subjects (id),
  lang TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('plain', 'shift', 'ctrl')),
  lines TEXT NOT NULL CHECK (json_valid(lines)),        -- JSON array of strings, top to bottom
  PRIMARY KEY (subject, lang, mode)
) STRICT, WITHOUT ROWID;

CREATE TABLE structures (
  controller INTEGER NOT NULL REFERENCES subjects (id),
  tiers TEXT NOT NULL CHECK (json_valid(tiers)),        -- JSON array of the tiers this structure covers
  max_tier INTEGER NOT NULL,
  size TEXT NOT NULL CHECK (json_valid(size)),          -- [x, y, z]
  origin TEXT NOT NULL CHECK (json_valid(origin)),      -- the controller's position in the box
  facing TEXT NOT NULL,
  palette TEXT NOT NULL CHECK (json_valid(palette)),    -- [{block, item}]: world-form key, placed-item key or null; entry 0 is air
  runs TEXT NOT NULL CHECK (json_valid(runs)),          -- [paletteIndex, count, …] over (y * sz + z) * sx + x
  PRIMARY KEY (controller, tiers)
) STRICT, WITHOUT ROWID;

CREATE TABLE carving_groups (
  grp TEXT PRIMARY KEY,
  ore TEXT
) STRICT, WITHOUT ROWID;

CREATE TABLE carving_members (
  grp TEXT NOT NULL REFERENCES carving_groups (grp),
  subject INTEGER NOT NULL REFERENCES subjects (id),
  PRIMARY KEY (grp, subject)
) STRICT, WITHOUT ROWID;

CREATE TABLE blocks (
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  color INTEGER NOT NULL,                               -- average side colour, 0xRRGGBB
  color_top INTEGER,                                    -- top colour when it differs
  light INTEGER NOT NULL,
  falls INTEGER NOT NULL,
  texture TEXT NOT NULL,
  texture_top TEXT
) STRICT;

-- M6 (DESIGN §5.3): the quest book and the in-game guide, read from the client pack. Additive, so user_version
-- stays. Quests and chapters are keyed by BetterQuesting's ids as alu reads them (DESIGN §6.6): a legacy id is its
-- number in hex ('47', '1bc'), any other the lowercase UUID. Text is alu's plain text (PACKDATA.en.md, "How the
-- text is cleaned up"); a link to another quest of the book is kept as '[questlink]<quest id>[/questlink]'.
CREATE TABLE quest_lines (
  line TEXT PRIMARY KEY,                                -- chapter id, the same form as quest ids
  ordinal INTEGER NOT NULL UNIQUE,                      -- the book's chapter order, from 0
  visibility TEXT,                                      -- as written; NULL when the chapter sets none
  icon INTEGER REFERENCES subjects (id)
) STRICT, WITHOUT ROWID;

CREATE TABLE quests (
  quest TEXT PRIMARY KEY,
  main INTEGER NOT NULL,
  visibility TEXT,                                      -- as written: NORMAL, CHAIN, UNLOCKED, SECRET, HIDDEN; NULL when absent
  logic TEXT NOT NULL,                                  -- how prerequisites combine: AND, OR, XOR, NAND, NOR, XNOR ('AND' when absent)
  task_logic TEXT NOT NULL,                             -- how tasks combine ('AND' when absent)
  repeat INTEGER,                                       -- ticks after completion until it can be done again; NULL: not repeatable
  auto_claim INTEGER NOT NULL,
  icon INTEGER REFERENCES subjects (id)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_line_members (
  line TEXT NOT NULL REFERENCES quest_lines (line),
  quest TEXT NOT NULL REFERENCES quests (quest),
  ordinal INTEGER NOT NULL,                             -- alu's order in the chapter: by prerequisite depth, then y, then x, then id
  x INTEGER NOT NULL, y INTEGER NOT NULL,               -- the quest's place on the chapter's canvas
  PRIMARY KEY (line, quest)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_prerequisites (
  quest TEXT NOT NULL REFERENCES quests (quest),
  ordinal INTEGER NOT NULL,                             -- the quest file's order, from 0
  prerequisite TEXT NOT NULL,                           -- a quest id; it may name no quest of the book, and then never counts as done
  PRIMARY KEY (quest, ordinal)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_tasks (
  quest TEXT NOT NULL REFERENCES quests (quest),
  task INTEGER NOT NULL,                                -- position in the quest from 0: the order the game shows and reports
  type TEXT NOT NULL,                                   -- BetterQuesting's task id as written, e.g. 'bq_standard:retrieval'
  consume INTEGER,                                      -- submitted items or fluids are taken; NULL when the task has no such setting
  any_one INTEGER NOT NULL DEFAULT 0,                   -- one of the items is enough (only tasks with items)
  ignore_nbt INTEGER NOT NULL DEFAULT 0,                -- NBT is ignored when comparing (only tasks with items)
  allow TEXT CHECK (allow IS NULL OR json_valid(allow)),  -- JSON array of the ways of making that count: 'craft', 'smelt', 'anvil'
  target TEXT,                                          -- hunt, meeting: the entity's name
  count INTEGER,                                        -- with target: how many, at least 1
  range INTEGER,                                        -- with target, except hunt: within how many blocks
  location TEXT CHECK (location IS NULL OR json_valid(location)),  -- {name?, dim?, x?, y?, z?, range?, biome?, structure?, invert?} as alu writes it
  PRIMARY KEY (quest, task)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_task_items (
  quest TEXT NOT NULL,
  task INTEGER NOT NULL,
  slot INTEGER NOT NULL,                                -- position from 0: the task's items in order, then its fluids
  subject INTEGER NOT NULL REFERENCES subjects (id),    -- an item (meta 32767: any variant), an NBT stack, or a fluid
  amount INTEGER NOT NULL,                              -- item count (at least 1) or fluid L
  ore TEXT,                                             -- BetterQuesting's OreDict: anything under this ore name also counts
  nbt TEXT CHECK (nbt IS NULL OR json_valid(nbt)),      -- NBT that is data, not identity (DESIGN §6.1)
  PRIMARY KEY (quest, task, slot),
  FOREIGN KEY (quest, task) REFERENCES quest_tasks (quest, task)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_rewards (
  quest TEXT NOT NULL REFERENCES quests (quest),
  reward INTEGER NOT NULL,                              -- position in the quest, from 0
  type TEXT NOT NULL,                                   -- as written, e.g. 'bq_standard:item', 'bq_standard:choice'
  completes TEXT,                                       -- questcompletion: the quest id it also completes
  amount INTEGER,                                       -- xp: how much
  levels INTEGER,                                       -- xp: 1 for levels, 0 for points; set exactly when amount is
  PRIMARY KEY (quest, reward)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_reward_items (
  quest TEXT NOT NULL,
  reward INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  subject INTEGER NOT NULL REFERENCES subjects (id),
  amount INTEGER NOT NULL,
  ore TEXT,
  nbt TEXT CHECK (nbt IS NULL OR json_valid(nbt)),
  PRIMARY KEY (quest, reward, slot),
  FOREIGN KEY (quest, reward) REFERENCES quest_rewards (quest, reward)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_text (
  quest TEXT NOT NULL REFERENCES quests (quest),
  lang TEXT NOT NULL,
  title TEXT NOT NULL,                                  -- '' when the quest has no name
  description TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('pack', 'pack-lang', 'translations')),  -- pack: the quest file itself
  PRIMARY KEY (quest, lang)
) STRICT, WITHOUT ROWID;

CREATE TABLE quest_line_text (
  line TEXT NOT NULL REFERENCES quest_lines (line),
  lang TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('pack', 'pack-lang', 'translations')),
  PRIMARY KEY (line, lang)
) STRICT, WITHOUT ROWID;

CREATE TABLE guide_pages (                              -- GuideNH pages: assets/<book>/guidenh/_<lang>/<path> in a guide pack
  book TEXT NOT NULL,
  path TEXT NOT NULL,                                   -- e.g. 'multiblocks/hv/vacuum_freezer.md'
  lang TEXT NOT NULL,                                   -- the page's language, spelled as names.lang is ('zh_cn' folder -> 'zh_CN')
  title TEXT,                                           -- the navigation title, else the first level-1 heading
  parent TEXT,                                          -- the parent page's path in the same book and language; as written when it names no page
  position INTEGER,                                     -- order among siblings
  icon TEXT CHECK (icon IS NULL OR json_valid(icon)),   -- {id, meta?} or {id, metas}, as alu writes items
  items TEXT NOT NULL CHECK (json_valid(items)),        -- JSON array of {id, meta?} or {id, metas: [meta | [from, to]]}
  quests TEXT NOT NULL CHECK (json_valid(quests)),      -- JSON array of quest book base64 ids, as written
  categories TEXT NOT NULL CHECK (json_valid(categories)),
  author TEXT,
  date TEXT,
  markdown TEXT NOT NULL,                               -- the body after the front matter, as written
  source TEXT NOT NULL CHECK (source IN ('pack', 'pack-lang', 'translations')),  -- pack: the guide pack itself
  PRIMARY KEY (book, path, lang)
) STRICT, WITHOUT ROWID;

-- M8 (DESIGN §5.3): GregTech's ore generation. Additive, so user_version stays.
CREATE TABLE dimensions (
  dim TEXT PRIMARY KEY,                                 -- internal name
  abbr TEXT NOT NULL,
  name TEXT NOT NULL,
  tier TEXT NOT NULL                                    -- GregTech's tier label key
) STRICT, WITHOUT ROWID;

CREATE TABLE ore_veins (
  vein TEXT PRIMARY KEY,                                -- GregTech's ore mix name
  name TEXT NOT NULL,                                   -- en_US
  weight INTEGER NOT NULL,                              -- the chance in a dimension is weight over the sum of its veins' weights
  size INTEGER NOT NULL, density INTEGER NOT NULL,
  min_y INTEGER NOT NULL, max_y INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE vein_members (
  vein TEXT NOT NULL REFERENCES ore_veins (vein),
  role TEXT NOT NULL CHECK (role IN ('primary', 'secondary', 'between', 'sporadic')),
  material TEXT NOT NULL,                               -- GregTech's internal material name
  subject INTEGER REFERENCES subjects (id),             -- the ore in the first stone it generates in; NULL when it has no block
  PRIMARY KEY (vein, role)
) STRICT, WITHOUT ROWID;

CREATE TABLE vein_dimensions (
  vein TEXT NOT NULL REFERENCES ore_veins (vein),
  dim TEXT NOT NULL,                                    -- dimensions.dim, or a name the ore plugin does not register
  min_y INTEGER NOT NULL, max_y INTEGER NOT NULL,       -- in this dimension
  PRIMARY KEY (vein, dim)
) STRICT, WITHOUT ROWID;

CREATE TABLE small_ores (
  small TEXT PRIMARY KEY,                               -- GregTech's generator name
  material TEXT NOT NULL,
  min_y INTEGER NOT NULL, max_y INTEGER NOT NULL,
  per_chunk INTEGER NOT NULL                            -- tries per chunk
) STRICT, WITHOUT ROWID;

CREATE TABLE small_ore_dimensions (
  small TEXT NOT NULL REFERENCES small_ores (small),
  dim TEXT NOT NULL,                                    -- as vein_dimensions.dim
  PRIMARY KEY (small, dim)
) STRICT, WITHOUT ROWID;

CREATE TABLE small_ore_drops (
  small TEXT NOT NULL REFERENCES small_ores (small),
  subject INTEGER NOT NULL REFERENCES subjects (id),    -- a possible drop
  PRIMARY KEY (small, subject)
) STRICT, WITHOUT ROWID;

CREATE TABLE underground_fluids (
  dim TEXT NOT NULL REFERENCES dimensions (dim),
  fluid INTEGER NOT NULL REFERENCES subjects (id),
  chance INTEGER NOT NULL CHECK (chance BETWEEN 0 AND 10000),  -- 1/10000 among the dimension's fluids, rounded down
  min_amount INTEGER NOT NULL, max_amount INTEGER NOT NULL,    -- L
  PRIMARY KEY (dim, fluid)
) STRICT, WITHOUT ROWID;

CREATE TABLE mob_drops (                                -- what a kubatech:mobs output slot carries besides item, amount and chance
  recipe INTEGER NOT NULL REFERENCES recipes (id),
  slot INTEGER NOT NULL,                                -- slots.slot, side 'out'
  type TEXT NOT NULL,                                   -- Normal, Rare, Additional, Infernal
  looting INTEGER NOT NULL, player_only INTEGER NOT NULL, variable INTEGER NOT NULL,
  enchant INTEGER,                                      -- level of the random enchantment
  damages TEXT CHECK (damages IS NULL OR json_valid(damages)),          -- [[damage, weight], ...]
  conditions TEXT CHECK (conditions IS NULL OR json_valid(conditions)), -- what changes the chance: mod class and fields
  PRIMARY KEY (recipe, slot)
) STRICT, WITHOUT ROWID;

-- Which machine a profile's numbers hold for; every profile is one recipe at a time, no parallels, no other bonus:
--   standard        a machine with normal overclocks
--   perfect         the Large Chemical Reactor's perfect overclocks
--   ebf-heat        an Electric Blast Furnace with the row's coil: heat discount and heat overclocks
--   pyrolyse-coil   a Pyrolyse Oven with the row's coil: the coil changes the duration
--   cracker-coil    an Oil Cracker with the row's coil: the coil lowers the EU/t
CREATE TABLE overclock_profiles (                       -- the overclock rule of a GregTech category's recipes
  category INTEGER PRIMARY KEY REFERENCES categories (subject),
  profile TEXT NOT NULL CHECK (profile IN ('standard', 'perfect', 'ebf-heat', 'pyrolyse-coil', 'cracker-coil'))
) STRICT;

CREATE TABLE overclocks (                               -- GregTech's OverclockCalculator, once per distinct input
  profile TEXT NOT NULL, eut INTEGER NOT NULL, ticks INTEGER NOT NULL,
  heat INTEGER NOT NULL,                                -- recipe heat in K; 0 outside ebf-heat
  coil TEXT NOT NULL,                                   -- HeatingCoilLevel; '' when the rule has no coil
  tier INTEGER NOT NULL,                                -- voltage tier, 0 = ULV
  out_ticks INTEGER NOT NULL, out_eut INTEGER NOT NULL,
  PRIMARY KEY (profile, eut, ticks, heat, coil, tier)
) STRICT, WITHOUT ROWID;

CREATE VIEW recipe_overclocks AS
  SELECT r.id AS recipe, o.tier, o.out_ticks AS ticks, o.out_eut AS eut, o.profile, NULLIF(o.coil, '') AS config_key
  FROM recipes r JOIN overclock_profiles p ON p.category = r.category
  JOIN overclocks o ON o.profile = p.profile AND o.eut = r.eut AND o.ticks = r.ticks
    AND o.heat = CASE WHEN p.profile = 'ebf-heat' THEN r.special ELSE 0 END
  WHERE r.display_only = 0;

CREATE VIEW item_view AS
  SELECT s.key AS item, i.registry, i.meta, i.mod_id, i.in_nei, n.name AS name_en
  FROM items i JOIN subjects s ON s.id = i.subject
  LEFT JOIN names n ON n.subject = i.subject AND n.lang = 'en_US';

CREATE VIEW slot_view AS
  SELECT r.key AS recipe, c.key AS category, sl.side, sl.slot, su.kind, su.key,
         sl.amount, sl.consumed, sl.chance
  FROM slots sl JOIN recipes r ON r.id = sl.recipe
  JOIN subjects c ON c.id = r.category JOIN subjects su ON su.id = sl.subject;
`;

/** Built after the bulk inserts: the slot index and the FTS table. */
export const DATA_DDL_LATE = `
CREATE INDEX slots_by_subject ON slots (subject, side);
CREATE VIRTUAL TABLE search USING fts5 (name, kind UNINDEXED, key UNINDEXED, lang UNINDEXED, tokenize = 'trigram');
`;

/** `changes.sqlite`: one release build against its predecessor's (DESIGN §5.4a). */
export const CHANGES_DDL = `${header}
CREATE TABLE dataset (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE recipe_changes (
  change TEXT NOT NULL CHECK (change IN ('added', 'removed', 'changed')),
  category TEXT NOT NULL, key TEXT, previous_key TEXT,
  CHECK ((change = 'added' AND key IS NOT NULL AND previous_key IS NULL)
      OR (change = 'removed' AND key IS NULL AND previous_key IS NOT NULL)
      OR (change = 'changed' AND key IS NOT NULL AND previous_key IS NOT NULL))
) STRICT;
CREATE TABLE item_changes (
  change TEXT NOT NULL CHECK (change IN ('added', 'removed')),
  item TEXT PRIMARY KEY
) STRICT, WITHOUT ROWID;
`;

/** `images.sqlite` (DESIGN §5.4): keyed by text, so it stands alone next to any `data.sqlite` of the same build. */
export const IMAGES_DDL = `${header}
CREATE TABLE dataset (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE images (sha256 TEXT PRIMARY KEY, png BLOB NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE icons (
  kind TEXT NOT NULL CHECK (kind IN ('item', 'stack', 'fluid')), key TEXT NOT NULL,
  image TEXT NOT NULL REFERENCES images (sha256),
  PRIMARY KEY (kind, key)
) STRICT, WITHOUT ROWID;
CREATE TABLE icon_gaps (
  kind TEXT NOT NULL, key TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('blank', 'magenta', 'checkerboard', 'error')),
  PRIMARY KEY (kind, key)
) STRICT, WITHOUT ROWID;
CREATE TABLE block_textures (                           -- M6: every block texture of the pack's jars and the vanilla jar
  texture TEXT PRIMARY KEY,                             -- '<domain>:<path>' of assets/<domain>/textures/blocks/<path>.png; also each blocks.texture name that only matches one case-insensitively
  image TEXT NOT NULL REFERENCES images (sha256),       -- 16 px square tiles, one per frame, stacked top to bottom (alu's tile_of per frame)
  frames INTEGER NOT NULL DEFAULT 1                     -- 1, or an animated texture's frame count
) STRICT, WITHOUT ROWID;
`;
