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
  PRIMARY KEY (recipe, side, slot)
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
CREATE TABLE block_textures (
  texture TEXT PRIMARY KEY,
  image TEXT NOT NULL REFERENCES images (sha256),
  frames INTEGER NOT NULL DEFAULT 1
) STRICT, WITHOUT ROWID;
`;
