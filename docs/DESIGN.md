# gtnh-almanac design

This document is normative. The research notes it draws on are in `docs/research/` (dated, not normative). When the code and this document disagree, fix one of them in the same PR. Research facts are dated. Facts not checked against a primary source are tagged `(unverified)`, and facts reasoned from code or docs without a direct check are tagged `(inferred)`. Unless a line says otherwise, research dates are 2026-12-20.

Contents: 1 Scope · 2 What the two exporters bring · 3 Pipeline stages · 4 Source of truth per domain · 5 Data model · 6 Identity rules · 7 Raw format · 8 Storage decision record · 9 Where outputs live · 10 Run keys and reruns · 11 Harness · 12 Exporter mod · 13 CI workflows · 14 Quality gates · 15 Release catalog and support policy · 16 Consumer contract · 17 Open questions · 18 Build order

---

## 1. Scope

**Goals**

1. Export the static game data of every supported GTNH release into SQLite files, one set per release (§8). They must stay queryable in place by a Node 24 process that has no dependencies.
2. Run everything in GitHub Actions on hosted `ubuntu-24.04` runners in a public repository: 4 vCPU, 16 GB RAM, 14 GB SSD (checked 2026-12-20), and about 19 GB free on `/` in practice (a `df` from an October 2025 image; not guaranteed). Local runs use the same CLI.
3. Rerun every supported release automatically whenever the exporter, the normalizer or the schema changes. Each stage reruns only when its inputs changed (§10).
4. Give everything in the data, including recipes, keys that stay stable across re-exports and across releases (§6).
5. Keep a bad export from replacing a good one (§14).

**Non-goals**

- Production planning and solving. Consumers do that; the alu brain vendors gtnh-factory-flow's solver for it (`brain/vendor/gtnh-planner/`).
- A website or a public API. The databases are public as files (§9.4).
- Packs older than 2.4.0, experimental builds, NEI background and layout images, and hard-coded wiki stat tables (§15, §4).

**Deliberate deviations from the workspace conventions** (`~/.local/src/CLAUDE.md`)

- `exporter/` is a Gradle project that follows the GTNH mod template, as both source exporters do. The TS `packages/*` layout governs everything else.
- Nothing in this project is a service, so there is no Postgres. The dataset is a set of files (§8).

## 2. What the two exporters bring

Both are MIT-licensed. alu is © 2026 oyaxira; gtnh-factory-flow is © 2026 Samiracle64 and © 2026 jackwrichards, and its sub-project has no licence file of its own, so it is covered by the repository root licence (inferred). Ported code keeps these notices in `NOTICE`.

| Capability | alu_gtnh_aiplayer @ `03f22a4` (fork main; the exporter, `tools/` and PACKDATA files are byte-identical to upstream `157ac18`) | gtnh-calc-oracle (gtnh-factory-flow @ `e493e36`) | gtnh-almanac takes |
|---|---|---|---|
| Where it runs | A client joined to a dedicated server, reading NEI | A dedicated server reading registries, plus a client icon pass at the main menu | Both, in one job: server collectors, then a client that joins that server |
| GT recipes | Through the NEI handler cache (`GTNEIDefaultHandler.getCache()` → `mRecipe`), with eut/ticks/special/fake | `RecipeMap.ALL_RECIPE_MAPS` directly: chances, inputChance, non-consumed inputs, alternatives, fluid alternatives, catalysts with a multiblock flag, fusion startup EU, overclock variants from GT's own calculator | Oracle's direct read, plus NEI's counts and keys as a cross-check |
| Other recipes | Every NEI page (~296k recipes in 2.9.0), but the non-GT pages lack energy and duration, fluids are drawn as items with a runtime meta, and alternatives are capped at 12 | Crafting, furnace, Thaumcraft, bees, crops, mobs, ore veins | Registry reads for those families; NEI for every other page, with full alternative lists and fluids resolved to names |
| Items and names | NEI item list (63,678 lines), names from a second launch in a second language | Names only as they appear inside recipes | NEI item list with en_US names and unlocalized keys; other languages resolved statically (§12.5) |
| Structures, Chisel, tooltips | StructureLib through BlockRenderer6343, CarvingUtils, Shift/Ctrl hover capture | — | alu's code |
| Icons | 32 px cells in 2048² sheets, alpha recovered by drawing each item on black and on white | 256 px PNG per stack (the item fills the central 128 px, inferred), GL state saved and restored per icon, GT tint fix, cells drawn over their empty base, blank/magenta filter, fluid icons | alu's alpha recovery and cell size, plus the oracle's GL hygiene, fixes, filters and fluid icons |
| Static files | Quest book, GuideNH, block textures read straight from the pack zip (Python) | Raw mod-jar textures as icon fallback | alu's readers, ported to TypeScript |
| Run supervision | Tick-driven readiness (NEI loaded, handler count stable ≥600 ticks, ≥1200 ticks in world), `export.ok`/`export.failed`, 90 s shutdown watchdog | Fail-fast log patterns, restart on exit 134/137 or OOM, adapter status per adapter | Both |
| Launch | Python launcher reading Prism `patches/` | Node launcher with library fallback hosts, Docker + Xvfb + Mesa | Upstream's own CI stack first (prism-bootstrap + HeadlessNH, §11.4); a TypeScript launcher combining both as the fallback; Xvfb + llvmpipe on the runner |

**Lessons that became rules**

- The oracle's CI workflow is a "decoy (no runner)". Real exports ran by hand in WSL, using scripts kept outside the repository. Here every step is an `almanac` command in this repository, and CI is the only publisher.
- The oracle's recipe ids hashed `GTRecipe.toString()`, which is a JVM identity hash. Its other recipes were numbered in game order, so every export re-minted about 37,000 ids, which led to a carry-over script and hand "grafts". Here keys come from content or from natural names (§6), with no ledger and no grafts.
- The oracle reflected MCP field names (`recipeWidth`, `thePlayer`), and those names do not exist in a production client (inferred). Here reflection on vanilla and Forge uses both MCP and SRG names.
- The oracle's special-case map ids (`gtpp.recipe.lftr.sparging` …) used `.equals` and would silently stop matching after GT++ merged into GT in 2.9.0-RC-1 (inferred). Here special-case ids are declared, and a declared id that is missing from a release produces a collector note and a G5 warning.
- A pass order in factory-flow's orchestrator turned the fluid-alpha fix into a no-op (checked by the research). Here stage order lives in one orchestrator function with a test.
- factory-flow once sorted its manifest by `publishedAt`, which handed everyone 2.8.4. Here the index is ordered by version.
- factory-flow had a second dedup by signature without ticks/EU, which dropped real recipes (inferred). Here only exact duplicates merge, into a `copies` count.
- alu's recipe refs are line numbers, and its icons and tooltips are tied to `items.jsonl` through `itemsSha1`. Here every row is keyed by identity.
- alu notes that some mods fix their names at startup, so it launches twice for two languages (`NeiExport.names`). Here the client records each name's unlocalized key, other languages resolve statically from lang files, and a second-language launch is an optional check that measures how often static resolution disagrees with the game (§12.5).

## 3. Pipeline stages

`almanac export <release>` runs one release through the stages below. A single orchestrator function in `packages/cli` owns the order. Each stage is also its own subcommand.

| # | Stage | Runs | Input | Output | Skipped when |
|---|---|---|---|---|---|
| 1 | resolve | Node | `catalog/releases.json`, store pointers | Plan entry: which stages to run (§10) | — |
| 2 | fetch | Node | Mirror object or upstream URL | Verified zips in the cache, unpacked `work/<release>/{server,client}` | No later stage needs the pack (outcome `build`) |
| 3 | game | Server JVM, then client JVM | Unpacked packs, exporter jar, JDK | `raw/<release>/game/<gameKey>/{server,client}/…` | `gameKey` raw exists |
| 4 | static | Node | Unpacked client pack | `raw/<release>/static/<staticKey>/…` | `staticKey` raw exists |
| 5 | build | Node | game raw, static raw | `data.sqlite`, `images.sqlite`, `keys.jsonl.zst`, `report.json` | `buildKey` equals the pointer's |
| 6 | gate | Node | New DBs, baselines (§14) | Gate results in `report.json` | — |
| 7 | publish | Node | Passing build | `db/<release>/<buildKey>/…`, then `pointers/<release>.json` | Gates failed: written to `rejected/` |
| 8 | index | Node, once per workflow run | All pointers, `keys.jsonl.zst` files | Missing `changes.sqlite` (§5.4a), `index.json`, job summary, failure issues | — |

Inside the game stage:

1. Boot the dedicated server with the exporter jar. The server writes `server/ready` on `FMLServerStartedEvent`, then runs the server collectors on a worker thread. Then it writes `server/run.json` and `server/done`. The server keeps running.
2. After `server/ready`, launch the client with `-Dalmanac.join=127.0.0.1:<port>`. The client joins, waits for NEI readiness (§12.2), and runs the client collectors in this order: NEI items, names, pages and recipes, structures, blocks, tooltips, icons. Then it writes `client/run.json` and `client/done` and shuts down, with a watchdog.
3. With `--verify-locale <lang>` only (§12.5), one more client launch with `-Dalmanac.only=names,tooltips` and that `lang` runs against the same server. Its raw output is keyed by `localeKey` (§10), so the en_US game raw is untouched.
4. Send `stop` to the server's stdin and wait for it to exit.

## 4. Source of truth per domain

Each category of data comes from exactly one source. The builder enforces this table, and it lives as data in `packages/build/src/sources.ts`. The other side's overlapping rows feed the cross-check gate G5 and never enter the dataset.

| Domain | Source (side) | Heritage | Why this source | Other side's role |
|---|---|---|---|---|
| Loaded mods and versions | Both | new | The server list is what the server runs; the client list adds client-only mods | `mods.on_server` / `on_client` |
| Ore dictionary | Registry `OreDictionary` (server) | oracle | Complete: includes names with no NEI-visible item, and has no 12-member cap | NEI slot alternatives resolve against it |
| Fluids and their properties | Registry `FluidRegistry` (server) | new | Fluid names are stable strings; properties exist only here | NEI fluid display items are resolved to these names |
| Item catalog | NEI item list (client) | alu | It is what a player can see and search, including NEI subtypes | Items referenced only by registry recipes get rows with `in_nei = 0` |
| Display names, en_US | Client, with each name's unlocalized key | alu | Localization exists only in the client; some names are fixed at startup | — |
| Display names, other languages | Static: GTNH-Translations, mod lang files, `GregTech_<lang>.lang` (§12.5) | new | No game launch per language | Optional `--verify-locale` client run, reported as disagreement counts |
| GT recipe maps, recipes, catalysts | Registry `RecipeMap` (server) | oracle | Full fields (long EU/t, special value, input/output chance, non-consumed, alternatives, fluid alternatives, fusion EU, catalysts with multiblock flag); the server is where recipes run | NEI GT pages: per-map counts and keys compared in G5 |
| Vanilla/Forge crafting | Registry `CraftingManager` (server) | oracle, with the SRG fix | Exact shape and unbounded ore inputs | NEI crafting pages compared in G5 |
| Furnace | Registry `FurnaceRecipes` (server) | oracle | Exact | NEI smelting page compared in G5 |
| Thaumcraft arcane/crucible/infusion/essentia smelting | Registry `ThaumcraftApi` (server) | oracle | Aspects and research keys | The NEI pages stay as well until the owner decides otherwise; counts compared by hand (M8) |
| Forestry bees, IC2 crops, CropsNH crops, EEC mob drops | Registries (server) | oracle | Mechanics data (raw chances, cycle ticks, drop modifiers) | As for Thaumcraft |
| Ore veins, small ores, underground fluids | `gtneioreplugin.util` helpers (server) | oracle | Only source | — |
| Every other NEI page | NEI (client) | alu | Only source; covers every mod uniformly | — |
| Catalysts of NEI pages | NEI catalysts (client) | alu | What NEI shows under the tab | — |
| Multiblock structures | StructureLib via BlockRenderer6343 dummy world (client) | alu | Only source | — |
| Chisel groups | `CarvingUtils` (server) | alu | A pure registry read; the server avoids GL timing | — |
| Tooltips (plain/Shift/Ctrl) | Hover capture (client) | alu | Needs a player and a GUI | — |
| Item and fluid icons | FBO render (client) | alu + oracle | Only source | — |
| Block colours | Client | alu | Render data | — |
| Block textures | Static read of jars | alu | Deterministic; no game needed | — |
| Quest book | Static read of `config/betterquesting` and txloader lang | alu | Only source | — |
| In-game guide | Static read of `config/guidenh/*.zip` | alu | Only source | — |
| Overclock variants | GT `OverclockCalculator` by reflection (server) | oracle | The game's own math | — |

Two oracle features are left out. Tooltip-derived machine configs (`machine-configs.mjs`) hard-code 2.9 metas and tooltip phrasings, so consumers derive them from `tooltips`. The hand-kept replays (EEC drop formulas, sparge byproducts, the bee production catalog) are tied to one GT version. Open question Q9 covers whether any of these return as derived tables.

## 5. Data model

### 5.1 Conventions

- Each release build has `data.sqlite` (text and numbers) and `images.sqlite` (PNG blobs), plus `changes.sqlite` against its predecessor (§5.4a). All three set `PRAGMA application_id = 1196707400` (ASCII `GTNH`) and `PRAGMA user_version = <schema>`. Schema starts at `1`.
- Every table is `STRICT`. Tables keyed by text are `WITHOUT ROWID`. Single-quoted string literals only: `node:sqlite` rejects double-quoted strings, because DQS is off in Node 24.22.2 and 26.13.0 (checked 2026-12-20). All the DDL in §5.2, §5.4, §5.4a and §5.5 executes, and its views answer queries, on both versions (checked 2026-12-20).
- Every referenceable thing is a row in `subjects` (kind and text key). The integer `subjects.id` is a local join key, assigned in sorted-key order so the file is deterministic. Consumers persist `kind` + `key`.
- Units: `eut` in EU/t (negative values clamped to 0, with a note), `ticks` in game ticks, fluid `amount` in L (= mB), `chance` as an integer in 1/10000 (`NULL` = always; 10000 is stored as `NULL`; 0 is kept as recorded, because GT registers some 0-chance display outputs, and its meaning per family is noted in `collectors.notes`). Item `amount` is a stack count. A non-consumed input, such as a programmed circuit, mold or extruder shape, is stored as `consumed = 0` with `amount` set to the count that must be present. GT's zero-size stack is stored as `amount = 1`.
- JSON columns (`extra`, `nbt`, `lines`, `notes`) hold canonical JSON: sorted keys, no whitespace. They are checked with `json_valid`.
- The build writes with `PRAGMA foreign_keys = ON` and `journal_mode = OFF`, inserts in key order, builds FTS last, and finishes with `VACUUM INTO` the output path.

### 5.2 `data.sqlite`: core tables (milestone 2)

```sql
PRAGMA application_id = 1196707400;
PRAGMA user_version = 1;

CREATE TABLE dataset (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
-- keys: release, channel, minecraft, pack_server_sha256, pack_client_sha256,
--       game_key, static_key, build_key, commit, languages, translations_commit, content_hash, notices
-- inputs and content only: build time and host live in the pointer (§9.2)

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
  in_nei INTEGER NOT NULL, nei_index INTEGER,          -- nei_index: list position, presentation only
  max_stack INTEGER, block INTEGER,                   -- NULL when only the server saw the item (no NEI entry)
  unlocalized TEXT                                     -- getUnlocalizedName(stack), the key for static name resolution
) STRICT;

CREATE TABLE stacks (                                  -- NBT-carrying variants of an item
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  item INTEGER NOT NULL REFERENCES subjects (id),
  nbt TEXT NOT NULL CHECK (json_valid(nbt))            -- canonical typed NBT JSON (§6.1)
) STRICT;

CREATE TABLE fluids (
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  mod_id TEXT, temperature INTEGER, density INTEGER, viscosity INTEGER,
  luminosity INTEGER, gaseous INTEGER NOT NULL, color INTEGER,
  unlocalized TEXT
) STRICT;

CREATE TABLE ore_members (                             -- as registered; meta 32767 = any meta
  ore INTEGER NOT NULL REFERENCES subjects (id),
  registry TEXT NOT NULL, meta INTEGER NOT NULL,
  PRIMARY KEY (ore, registry, meta)
) STRICT, WITHOUT ROWID;

CREATE TABLE choice_members (                          -- explicit alternative lists, uncapped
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

CREATE TABLE categories (                              -- a GT map, a registry family, or an NEI page
  subject INTEGER PRIMARY KEY REFERENCES subjects (id),
  native TEXT NOT NULL,                                -- the id as this release spells it
  source TEXT NOT NULL CHECK (source IN ('registry', 'nei')),
  family TEXT NOT NULL,                                -- gregtech, crafting, smelting, thaumcraft, bees, crops, mobs, nei
  mod_id TEXT, handler_class TEXT,
  grid INTEGER NOT NULL DEFAULT 0,
  read_mode TEXT NOT NULL CHECK (read_mode IN ('registry', 'all', 'per-item')),
  truncated INTEGER NOT NULL DEFAULT 0,                -- 1: per-item reading hit its time limit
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
  key TEXT NOT NULL UNIQUE,                            -- §6.4
  category INTEGER NOT NULL REFERENCES categories (subject),
  natural TEXT,                                        -- natural key for bees/crops/mobs (§6.5)
  eut INTEGER, ticks INTEGER, special INTEGER,
  width INTEGER, height INTEGER,                       -- shaped grids only
  copies INTEGER NOT NULL DEFAULT 1,                   -- exact duplicates registered by the game
  display_only INTEGER NOT NULL DEFAULT 0,             -- GT mFakeRecipe: shown by NEI, matched by the machine's own logic
  hidden INTEGER NOT NULL DEFAULT 0,                   -- GT mHidden
  extra TEXT CHECK (extra IS NULL OR json_valid(extra))  -- family fields: fusion startup EU, aspects, research key
) STRICT;

CREATE TABLE slots (
  recipe INTEGER NOT NULL REFERENCES recipes (id),
  side TEXT NOT NULL CHECK (side IN ('in', 'out', 'other')),
  slot INTEGER NOT NULL,                               -- §6.4 slot order rule
  subject INTEGER NOT NULL REFERENCES subjects (id),   -- item, stack, fluid, ore or choice
  amount INTEGER NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 1 CHECK (consumed IN (0, 1)),
  chance INTEGER CHECK (chance BETWEEN 0 AND 9999),    -- in: chance to be consumed; out/other: chance to appear
  nbt TEXT CHECK (nbt IS NULL OR json_valid(nbt)),     -- NBT that is data, not identity (§6.1); not part of the recipe key
  position INTEGER,                                    -- index in the game's own list (§6.4); not part of the recipe key
  PRIMARY KEY (recipe, side, slot)
) STRICT, WITHOUT ROWID;

CREATE TABLE gt_recipe_categories (                    -- GregTech's RecipeCategory: NEI's handler name for the recipe
  recipe INTEGER NOT NULL REFERENCES recipes (id),
  name TEXT NOT NULL,                                  -- the map's name unless GregTech gives the recipe its own page
  PRIMARY KEY (recipe, name)                           -- merged copies keep each name
) STRICT, WITHOUT ROWID;
CREATE INDEX slots_by_subject ON slots (subject, side);

CREATE VIRTUAL TABLE search USING fts5 (name, kind UNINDEXED, key UNINDEXED, lang UNINDEXED, tokenize = 'trigram');
```

GT recipes with `!mEnabled || mDuration < 0` are skipped, as the oracle does. The skipped count goes into the collector's `notes`.

### 5.3 Domain tables added by later milestones

These are defined in the milestone that fills them. Columns follow §5.1, and the subject of each row is a `subjects` row.

- M5: `tooltips (subject, lang, mode CHECK IN ('plain','shift','ctrl'), lines JSON, PK (subject, lang, mode))`, `structures (controller subject, tier, …)` ported from alu's `structures.jsonl`, `carving_groups (grp, ore)` and `carving_members (grp, subject)`, `blocks (subject, color, light, falls, texture, texture_top)`.
- M6 (`packages/schema/src/ddl.ts` holds the definitions): `quest_lines`, `quests`, `quest_line_members` (x, y and alu's order within a chapter), `quest_prerequisites`, `quest_tasks` and `quest_task_items`, `quest_rewards` and `quest_reward_items` (item references are subjects), `quest_text (quest, lang, title, description, source)`, `quest_line_text`, and `guide_pages (book, path, lang, title, parent, position, icon, items, quests, categories, author, date, markdown, source)`. Raw static records keep facts as written; the builder applies alu's cleaning and defaults. `images.sqlite.block_textures` holds every block texture of the pack as `<domain>:<path>` (domain lowercased), one 16 px tile per frame stacked top to bottom, with `frames` from the `.mcmeta` (24,631 on 2.9.3, 1,562 animated).
- M8: `overclock_profiles` (category → rule) and `overclocks` (GregTech's result per distinct rule, EU/t, ticks, heat, coil and voltage tier), with the view `recipe_overclocks (recipe, tier, ticks, eut, profile, config_key)` joining them to recipes: 295,000 stored rows stand for 2.6 million on 2.9.3. `mob_drops` holds what a mob's output slot carries besides item, amount and chance. Also in `packages/schema/src/ddl.ts`, `dimensions`, `ore_veins`, `vein_members`, `vein_dimensions`, `small_ores`, `small_ore_dimensions`, `small_ore_drops` and `underground_fluids`. A vein's chance in a dimension is its `weight` over the sum of the weights there, so no rounded number is stored. Bees, crops and mob drops are recipe families with natural keys (§6.5).
- Only if another language is added (M9 is dropped): `search_cjk USING fts5 (grams, kind UNINDEXED, key UNINDEXED, lang UNINDEXED, tokenize = 'unicode61')`. `grams` holds each CJK run of a name split into overlapping bigrams plus single characters, space-separated; the consumer splits its query the same way. This closes the trigram gap for 1–2 character CJK queries: 钢, 钢板, 熔融钢 and 马达 all matched as expected on Node 24.22.2 (checked 2026-12-20). `quest_text` and `guide_pages` rows for other languages, with `source`.

### 5.4 `images.sqlite`

Keyed by text so it stands alone; consumers can fetch it separately.

```sql
CREATE TABLE dataset (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;   -- same release/build_key as data.sqlite
CREATE TABLE images (sha256 TEXT PRIMARY KEY, png BLOB NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE icons (kind TEXT NOT NULL CHECK (kind IN ('item', 'stack', 'fluid')), key TEXT NOT NULL,
  image TEXT NOT NULL REFERENCES images (sha256), PRIMARY KEY (kind, key)) STRICT, WITHOUT ROWID;
CREATE TABLE icon_gaps (kind TEXT NOT NULL, key TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('blank', 'magenta', 'checkerboard', 'error')), PRIMARY KEY (kind, key)) STRICT, WITHOUT ROWID;
CREATE TABLE block_textures (texture TEXT PRIMARY KEY, image TEXT NOT NULL REFERENCES images (sha256),
  frames INTEGER NOT NULL DEFAULT 1) STRICT, WITHOUT ROWID;
```

Identical renders share one `images` row. Icons are 32 px cells by default (2× the 16 px textures, as alu does). `almanac.icons.size` sets the size per run.

### 5.4a `changes.sqlite`: one release against its predecessor (§6.7)

This file is separate so that `data.sqlite` stays a pure function of its own `buildKey`. Releases build in parallel, and a predecessor may be rebuilt in the same workflow run. The index job writes `changes.sqlite` for each (release build, predecessor build) pair that has none yet.

```sql
CREATE TABLE dataset (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
-- release, build_key, previous_release, previous_build_key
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
```

Each build also writes `keys.jsonl.zst`: recipe key, category, family key (§6.7), plus item keys. The index job computes changes from these files without downloading whole databases.

### 5.5 Views for consumers

```sql
CREATE VIEW item_view AS
  SELECT s.key AS item, i.registry, i.meta, i.mod_id, i.in_nei, n.name AS name_en
  FROM items i JOIN subjects s ON s.id = i.subject
  LEFT JOIN names n ON n.subject = i.subject AND n.lang = 'en_US';

CREATE VIEW slot_view AS
  SELECT r.key AS recipe, c.key AS category, sl.side, sl.slot, su.kind, su.key,
         sl.amount, sl.consumed, sl.chance
  FROM slots sl JOIN recipes r ON r.id = sl.recipe
  JOIN subjects c ON c.id = r.category JOIN subjects su ON su.id = sl.subject;
```

### 5.6 Schema evolution

- Additive changes (new table, new nullable column, new view, new `family` value) keep `user_version`.
- Breaking changes bump `user_version` and add an entry here describing the change and what consumers do. This covers renaming or removing a column, changing a column's meaning or unit, and any change to an identity rule in §6, since every key would change. Retired releases keep the schema they were built with, and `index.json` records `schema` per release.
- Migration log: none yet.

### 5.7 Content hash

`content_hash` is the sha256 of `almanac dump --canonical` for the database. That dump writes every content table in a fixed order, one canonical JSON array per row, ordered by text key. Integer ids are replaced by `kind:key`. It leaves out `dataset`, `search`, and the timing column `collectors.ms`. The images database has its own hash over `icons`, `icon_gaps`, `block_textures` and image sha256s. A build whose hash equals the published one is a no-op publish: the pointer gets the new `buildKey`, and the same files are referenced.

## 6. Identity rules

All key derivation lives in `packages/schema/src/identity/`, with golden tests. The exporter emits names and facts and never computes keys.

### 6.1 Items, stacks, NBT

- **Item key:** `<registry>@<meta>`. `registry` is exactly `Item.itemRegistry.getNameForObject(item)`, case kept, for example `gregtech:gt.metaitem.01@11305`. `meta` follows the rule the alu body uses for every stack it reports: `isItemStackDamageable() ? 0 : getItemDamage()`. Dataset keys therefore join with what a player or bot holds. The exporter applies it on a copy of the stack, because some items' `getDamage` writes NBT (GT++ `BaseItemDamageable`), and every collector uses the one helper (`Forms.meta`). A stored 32767 is kept as it is. Meta 32767 means "any meta" and appears only in `ore_members` and in choice members built from wildcard inputs, never as an `items` row.
- **Stack key:** `<item key>#<h16>`, where `h16` is the first 16 hex characters of the sha256 of the stack's canonical NBT JSON. A stack subject references its `item`.
- **Empty NBT.** An empty compound counts as no NBT.
- **When NBT is identity.** A stack with NBT becomes a `stack` subject when NEI's item list shows it as its own entry (NEI already treats it as a distinct thing), or when its registry name or its item key is on the allowlist `packages/schema/data/nbt-identity.json`. OpenComputers disks (`OpenComputers:item@4`) are on it because NEI lists the 11 loot disks in some exports of 2.9.3 and not in others (checked 2026-12-21). Every other NBT stays data: it goes in `slots.nbt` and out of the recipe key, so display-only tags cannot split identity. The build reports items whose slots carry several distinct NBT values, as candidates for the allowlist.
- **Canonical NBT JSON:** the exporter writes NBT as typed JSON. The root compound is a plain object mapping tag names to typed values. A typed value is a one-key object naming its type: `{"b":1}`, `{"s":1}`, `{"i":1}`, `{"l":"123"}` (decimal string), `{"f":"3fc00000"}` and `{"d":"…"}` (IEEE-754 bits in hex), `{"str":"…"}`, `{"ba":"<base64>"}`, `{"ia":[…]}`, `{"list":[…]}`, `{"c":{…}}`. The canonicalizer sorts compound keys by JavaScript string order and serializes without whitespace. The canonicalizer is the same for identity NBT and data NBT.

### 6.2 Fluids, ore names, choices

- **Fluid key:** the Forge fluid name (`Fluid.getName()`). The exporter resolves NEI fluid display items (`NotEnoughItems:neiFluidDisplay`, GT fluid display items) to fluid names through `FluidRegistry` inside the JVM. Containers (buckets, cells) stay items.
- **Ore key:** the ore dictionary name, exactly as registered.
- **Choice key:** `h16` of the sha256 of the member refs (`<kind>:<key>`), sorted and joined with `\n`. A member whose own amount differs from the slot's enters as `<kind>:<key>*<amount>`, and `choice_members.amount` stores it. GT fluid alternatives are like that: 72 L solder, 144 L tin and 288 L lead are different alternatives. An alternative list matches an ore name only when no member has an amount of its own. A choice is an alternative list that is not an ore name: NEI permutations, GT `mOreDictAlt`, `mAltFluidInputs`. An input whose alternatives equal an ore name's members exactly, or that came from an ore-dictionary list (§12.3), becomes an `ore` slot. An exact match counts only when exactly one ore name has that member set.
- **Wildcard inputs and lists of one.** A single input with meta 32767 is an alternative list over `<registry>@32767`. It becomes the `ore` slot whose members are exactly that, under the same rule, and otherwise a one-member choice. An alternative list with one distinct member is that member.

### 6.3 Categories

| Family | Key |
|---|---|
| GT recipe map | `gt:<canonical map id>`, where the canonical id is the newest spelling of `RecipeMap.unlocalizedName` after the aliases |
| Vanilla/Forge crafting, furnace | `minecraft:crafting`, `minecraft:smelting` |
| Thaumcraft | `thaumcraft:<type>` (`arcane`, `crucible`, `infusion`, `essentia-smelting`) |
| Natural-key families | `forestry:bees`, `ic2:crops`, `cropsnh:crops`, `kubatech:mobs` |
| NEI page | `nei:<recipe id>/<handler class>`. The recipe id is NEI's own (`RecipeCatalysts.getRecipeID`: the overlay id, else the handler id). NEI shares one recipe id among every page of a kind (2.9.3: twenty `crafting` pages from AE2, ProjectRed, Blood Magic and others; three `metalformer` pages), so the class is always part of the key, and a page keeps its key when another mod adds one with the same id. When the recipe id is the class itself, the key is `nei:<class>`; an NEI without recipe ids gives `nei:<class>/<overlay>`. Pages still equal after that get the slug of their English name appended |

- Aliases live in `packages/build/data/category-aliases.json` as `{from, to, before}` entries scoped by release (for example, GT++ maps `gtpp.recipe.*` → `gt.recipe.*` before `2.9.0-rc-1`, inferred from factory-flow's `carry-recipe-ids.mjs`, to be verified per release in M7). `categories.native` keeps the release's own spelling, and the body's `recipeKey` matches against `native`.
- Two categories with the same key in one release fail gate G2.

### 6.4 Recipes

- **Content key:** `h16(sha256(canonicalJSON(["recipe", category, width, height, eut, ticks, special, extra, slots])))`, where `slots` is `[[side, slot, kind, key, amount, consumed, chance], …]` in stored order and absent values are `null`. `extra` is part of identity. Descriptive data goes in separate tables instead of `extra`.
- **Slot order:** registry families keep the game's array order, because order can carry meaning (GT assembly line inputs). The slot number is the raw array index, and an empty (`null`) position leaves a gap; for shaped crafting the gap is the shape. NEI grid pages use the grid index 0–8; inputs without one are sorted and numbered from 9. NEI non-grid pages are sorted by `(side, kind, key, amount, consumed, chance)` and renumbered, because NEI's permutation order is not a property of the recipe.
- **Unstable game order.** Some GT maps build their output arrays in an order that changes from one export to the next, though the slots are the same. In 2.9.0–2.9.3 (two game runs of each, checked 2026-12-22) that is every `gt.recipe.eyeofharmony` recipe and the 45 bee product recipes in each of `gt.recipe.centrifuge` and `gt.recipe.multicentrifuge` in 2.9.0 and 2.9.3; inputs were stable everywhere (checked 2026-12-20). Maps listed in `packages/build/data/unordered-outputs.json`, each with its reason, have their outputs sorted like an NEI page's. Every other map keeps the game's order, because output position can mean something (distillation tower layers). Gate G7 finds a newly unstable map, because a whole category's keys churn on a re-export. Adding a map to the list changes that map's keys, so it counts as an identity change for that category: the same PR adds a G7 acknowledgement for each active release.
- **Game position.** `slots.position` is the slot's index in the game's own list: GT item slots, then fluid slots, then special items. It equals `slot` where the game's order is kept, and tells the original order where outputs are sorted. It is `NULL` where the order is unknown or changes between launches: NEI pages, the recipes `unordered-outputs.json` names in `unstableInputs`, and merged copies that disagree. It is not part of the key.
- **Rotating examples.** Some NEI pages draw the current entry of a rotating list next to the recipe: the furnace-like pages show one fuel, and the fuel page shows one smelting recipe. The entry is the same on every recipe of the page and depends on the clock, so it is not part of the recipe, and it gave all 13,486 recipes of five pages new keys on a re-export of 2.9.3. The slots listed in `packages/build/data/rotating-examples.json`, by handler class and raw position, are left out, and the build report notes how many. Adding a page changes its keys, with the same G7 acknowledgements as an unstable order.
- **Merged outputs.** The bee produce page draws one product as the result and the rest beside it, and which one it is changes from one export to the next. For pages in `packages/build/data/merged-outputs.json`, by handler class, the `other` slots are stored as outputs, which drops the distinction. Adding a page changes its keys, with the same G7 acknowledgements.
- **Volatile pages.** Some pages draw an example the game picks per export: a material, a colour, a drop amount. Their recipes are stored as exported, but their keys do not survive a re-export, so consumers must not persist them. They are listed in `thresholds.G7.volatile`.
- **Stored order** (the order of `slots` in the content key): side `in`, then `out`, then `other`, then slot number. `consumed` enters the key as `0`/`1`.
- **Duplicates:** rows with equal content in one category merge into one row with `copies = n`. Rows that differ in anything stay separate, including recipes that differ only in ticks or EU/t. The attributes of merged copies combine so that input order cannot change them: `display_only` and `hidden` are set only when every copy has them, and each slot keeps the smallest data `nbt` (`NULL` first).
- **Collisions:** equal keys with different canonical content fail G2. With 64-bit keys and 10⁶ recipes, the chance of a collision is about 3·10⁻⁸.
- `display_only` and `hidden` are attributes, not identity.
- **Comparison key** (for gate G5 only, never stored as identity; `packages/schema/src/identity/compare.ts`): `h16(sha256(canonicalJSON(["cmp", gtMap, ins, outs, eut, ticks])))`. `gtMap` is the canonical GT map (§6.3); for an NEI GT page it comes from the recipe map its handler wraps. Each slot enters as `[sorted unique member refs, amount]`, where a plain subject is a set of one, an ore slot on the server expands to the ore's registered members, and a choice is its members. That way an ore slot, a choice with the same members, and NEI's permutation list compare equal. `ins` and `outs` are each sorted. Chance, consumed flags and `extra` are left out, because NEI GT pages lack them. EU/t is compared raw on both sides, before any clamp.

### 6.5 Natural keys

Bees (`species uid`), IC2 crops (`owner:name`), CropsNH crops (`id`) and EEC mob drops (entity key) are identified by their game name: `h16(sha256(canonicalJSON(["natural", category, naturalKey])))`, with `recipes.natural` holding the name. Their numbers can change between releases while the key stays, and `recipe_changes` records `changed`; for that, `keys.jsonl.zst` carries a content hash after the family key of each of these recipes. Ore veins, small ores and underground fluids are keyed by vein name or by `dimension:fluid` in their own tables.

### 6.6 Quests and guide

Quests keep BetterQuesting's ids as alu reads them: the legacy numeric id as lowercase hex, else the lowercase UUID (`packages/schema/src/identity/quest.ts`, golden-tested against Python's `uuid`). Chapter ids use the same form, and can equal a quest id, so they live in their own tables. Quest records carry their position in the quest database, which fixes chapter order where the prerequisite graph has cycles (17 on 2.9.3). From 2.9.3 the pack ships one `config/betterquesting/DefaultQuests.json.gz` rather than the per-quest `DefaultQuests/` directory alu read on 2.9.0; the reader takes either (checked 2026-12-21). Guide pages are keyed by `(book, path)`. Text rows add `lang`.

### 6.7 Across releases

- Keys are pure functions of content, so a recipe unchanged between releases has the same key in both. Consumers can carry plan bindings across releases by key.
- `changes.sqlite` (§5.4a) compares release R with `previous_release` (§15.3). An unchanged recipe does not appear. A `changed` pair matches a removed and an added recipe with the same **family key**, which is the category plus the sorted output refs plus the sorted input refs, amounts excluded, when that family key is unique on both sides. For natural-key families, a pair is `changed` when the content under one key differs. Everything else is `added` or `removed`.

## 7. Raw format

The exporter and the static readers write raw input. It is the cache that lets the normalizer rerun without the game.

```
<raw>/server/            <raw>/client/                <raw>/static/
  run.json                 run.json                     run.json
  ready                    <collector>.jsonl.gz …       quests.jsonl.gz, questlines.json,
  <collector>.jsonl.gz …   icons.zip (STORED,           guide.jsonl.gz, lang.jsonl.gz,
  done                       <sha256>.png entries)      textures.zip, textures.jsonl.gz
                           names.<lang>.jsonl.gz …
                           done
```

- **JSONL:** one record per line, gzip-compressed with `java.util.zip` (JDK only). Each file is written as `*.part` and renamed when closed. `done` is written last, and a side counts only when `done` exists.
- **`run.json`:** `{side, format, exporter: {tree, jarSha256}, java, lang, release, startedAt, finishedAt, status: "ok" | "failed", collectors: [{id, status, rows, ms, notes: []}]}`. The loaded mods are the `mods` collector's records, not a `run.json` field. The harness passes `exporter.tree` and `release` to the JVM as `-Dalmanac.*` properties. `exporter.tree` is `tree(exporter/src/main)`. The builder refuses raw input whose `exporter.tree` differs from the tree in its `gameKey` (§10).
- **Stack form:** `{"r": "<registry>", "m": <meta>, "n": <count>, "nbt": {…}?}`. **Fluid form:** `{"f": "<fluid name>", "l": <litres>}`. **Alternatives:** `{"any": [stack | fluid, …], "ore": "<name>"?, "n": <count>}`. **Slot:** `{"i": stack | fluid | alternatives, "chance"?: <1/10000>, "consumed"?: false, "grid"?: 0–8}`; slot arrays hold `null` at empty positions. Chances are integers in 1/10000. Raw records carry facts only: a zero-size GT stack is written with `"n": 0`, and the builder turns it into `amount = 1, consumed = 0`.
- `nei-pages` records carry an `index`, which `nei-recipes.page` refers to. `nei-items` records carry the list position as `index`. Both are explicit fields, so line order never matters (G6).
- The builder also reads `<collector>.jsonl` without gzip, which is how the synthetic fixtures in `packages/build/tests/fixtures/raw/` are written.
- Each collector's record schema is a zod schema in `packages/schema/src/raw/<collector>.ts`. That file is the contract, and changing it is a schema change (§5.6 rules apply to raw formats through `run.json.format`).

## 8. Storage decision record

**Context.** The brain reads alu's packdata today. It parses a ~100 MB `recipes.jsonl` at startup (0.9 s) and keeps a ~30 MB index plus a 200 MB RSS spike, and its recipe refs are line numbers (alu `docs/PACKDATA.en.md`, Recipes). factory-flow ships one big JSON plus gzip shards for its website. The owner suggested SQLite. A release has ~300k recipes, ~64k items, 55k tooltips, 3.8k quests and ~64k icons (2.9.0 counts from alu). There are 20 releases now, with more each year.

**Criteria**

| # | Criterion |
|---|---|
| C1 | The consumer queries in place, with no full parse and no consumer-built index |
| C2 | The consumer needs no new runtime dependency: the Node 24 brain without npm packages, the Python stdlib |
| C3 | Typed and self-describing: constraints, schema version and file identity travel with the data |
| C4 | One file per release and purpose: atomic publish, one checksum, one GET to pull |
| C5 | Small on the wire |
| C6 | Cross-release comparison is cheap |
| C7 | A human can read and diff it |
| C8 | Licensing classes can be separated (text versus images) |
| C9 | Reach: browsers (WASM), Cloudflare tools, CLIs |
| C10 | Simple to write from Node in CI |

**Alternatives**

| Option | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | C10 |
|---|---|---|---|---|---|---|---|---|---|---|
| JSONL + gzip per table (alu today) | ✗ full scan | ✓ | ✗ schema only in docs | ✗ many files | ✓ | ~ huge text diffs | ✓ best | ✓ | ✓ | ✓ |
| One JSON + gzip shards (factory-flow) | ~ shards only | ✓ | ✗ | ✗ | ✓ | ✗ | ~ | ✓ | ✓ web | ~ layout-coupled writers |
| **SQLite per release** | ✓ indexes, FTS5, JSON | ✓ `node:sqlite`, Python `sqlite3` | ✓ STRICT, CHECK, FK, `application_id`, `user_version` | ✓ | ✓ with zstd | ✓ `ATTACH` | ~ via `almanac dump` | ✓ separate files | ✓ sql.js / wa-sqlite, D1 import (unverified limits) | ✓ `node:sqlite` |
| DuckDB file | ✓ | ✗ native npm package | ✓ | ✓ | ✓✓ | ✓✓ | ~ | ✓ | ~ duckdb-wasm | ✓ |
| Parquet per table | ~ point lookups need a reader | ✗ | ✓ typed | ✗ | ✓✓ | ✓ | ✗ | ✓ | ✓ analytics | ~ |
| Postgres (workspace service default) | ✓ | ✗ server + driver | ✓ | ✗ a service, not an artifact | — | ✓ | ✗ | ~ | ~ | ✓ |
| protobuf / msgpack / FlatBuffers | ~ | ✗ codegen or deps | ~ | ✓ | ✓✓ | ✗ | ✗ | ✓ | ~ | ~ |
| JSONL in a git data repo | ✗ | ✓ | ✗ | ✗ | ✗ | ✓✓ git history | ✓✓ | ✗ public-repo licensing | ✓ | ✓ |

**Decision.**

1. Publish SQLite per release: `data.sqlite` and `images.sqlite`, plus a small `changes.sqlite` against the predecessor (§5). All use STRICT tables and are stored zstd-compressed as `*.sqlite.zst`. zstd is in `node:zlib` (`zstdCompressSync`/`zstdDecompressSync`) on Node 24.22.2 and 26.13.0 (checked 2026-12-20), so pulling needs no dependency.
2. Keep raw exporter output as gzip JSONL. Java writes it with the JDK alone, streaming and crash-tolerant, and it is the rebuild cache (§10).
3. Offer canonical JSONL on demand (`almanac dump`) for reading and diffing. It is a view and is never published.

Two further criteria also favour SQLite: lazy HTTP access (a range-request VFS can read an uncompressed `data.sqlite` without downloading it) and format stability (the file format has been stable since 2004).

**Why SQLite wins.** It is the only option that meets C1–C4 together for the first consumer. `node:sqlite` ships in Node 24 with SQLite 3.53.4, FTS5 (trigram), JSON1, RTREE and the session extension, and it raises no ExperimentalWarning (checked 2026-12-20). DuckDB and Parquet are stronger for analytics across releases but cost the brain a native dependency. Either can be derived from the SQLite files later if analytics become a need.

**Why one file set per release rather than one shared database.** Matrix jobs build releases in parallel, a rebuild of one release must not rewrite another's file, and each consumer needs one release. Cross-release history comes from `changes.sqlite` and `ATTACH`. A `history.sqlite` (key → first/last release) is cheap to derive because keys are content-derived (Q12).

**Search and CJK.** `search` is an FTS5 trigram index over every `names` row. Trigram does not match 2-character CJK queries such as 钢板, while `LIKE '%钢板%'` on `names` does (checked 2026-12-20). Consumers use `LIKE` for queries shorter than 3 characters. A dedicated CJK bigram table is Q11.

**Consequences.** The schema is the consumer contract (§16). Output must stay readable by SQLite 3.53.4, and CI enforces this by opening fixture-built databases under Node 24. Size estimates (unverified, measured in M2 and M5): `data.sqlite` 150–250 MB, about 30–60 MB as zstd; `images.sqlite` 60–120 MB. M2 measured synthetic GT-only builds on Node 26.15.1 (2026-12-20): 10k recipes with 43k slots and 33k items gave 6.6 MB (1.5 MB as zstd) in 1.1 s at 210 MB peak RSS; 100k recipes with 434k slots and 95k items gave 35.6 MB (11.6 MB as zstd) in 8.0 s at 748 MB peak RSS. That is about 3.6 MB per 10k recipes at scale, before names, tooltips and FTS rows for a real item list (inferred).

**Revisit when** a consumer needs cross-release analytics (add a derived Parquet/DuckDB export), a browser consumer needs range reads (tune `page_size` and serve through an HTTP VFS), or a release outgrows 1 GB.

## 9. Where outputs live

### 9.1 Licensing facts (as each project states them, checked 2026-12-20; no legal conclusions)

- The pack (config, scripts, quests) is CC BY-NC-SA 4.0. Its §4 grants database extraction for non-commercial use only, with attribution and ShareAlike.
- GT5-Unofficial and DreamAssemblerXXL are LGPL-3.0. NewHorizonsCoreMod and GTNH-Translations are GPL-3.0. Third-party `external_mods` (Thaumcraft, IC2, Witchery, …) carry their own terms, often all-rights-reserved (unverified per mod).
- Mojang's EULA and Usage Guidelines name textures, images, models and screenshots as Mojang assets, forbid redistributing game files, and require "NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT" on public use.
- Downloading public-repo workflow artifacts needs read access, and a public repo grants that to every signed-in user (inferred). So artifacts in this repository count as public.

### 9.2 Layout

The store is the private bucket `gtnh-almanac` on the owner's cloudflare-fs, reached through its S3-compatible endpoint (`cffs://gtnh-almanac`). It uses a key pair scoped to that bucket alone. The local `file:` store mirrors the layout, and `r2://` (Cloudflare R2) stays a supported backend.

**Why cloudflare-fs (decided 2026-12-21).** The owner's rule was cloudflare-fs when the store would exceed 10 GB. The estimate, built from M3's measured 2.9.3 sizes:
- the pack mirror is about 1.3 GB per release, about 27 GB for 20 stables;
- raw input plus builds, once M5 adds icons, NEI and tooltips, are about 1 GB per release under §9.2 retention, about 20 GB in all;
- that makes about 45 GB at full backfill, and about 2.4 GB today.

cloudflare-fs also chunks content-defined (FastCDC) and dedups, and consecutive pack zips share most of their mod jars byte for byte. Its properties the pipeline depends on, from its S3.md (checked 2026-12-21):
- read-after-write consistency, kept through R2 staging;
- a ~5 s commit floor per write;
- multipart upload, which the client uses above 64 MiB, because Cloudflare caps a request body below a pack's size;
- listings capped at 1000 keys per request, well above any per-release prefix;
- keys limited to `A-Za-z0-9-._~/`, which every layout key satisfies.

A missing bucket lists as empty there, so every command checks the bucket first (`Store.verify`).

```
packs/<release>/<sha256>.zip                     private mirror of upstream zips, read only by CI
raw/<release>/game/<gameKey>/{server,client}/…   §7
raw/<release>/static/<staticKey>/…
db/<release>/<buildKey>/data.sqlite.zst
db/<release>/<buildKey>/images.sqlite.zst
db/<release>/<buildKey>/keys.jsonl.zst           recipe, family and item keys for change computation
db/<release>/<buildKey>/report.json              counts and gate results
changes/<release>/<buildKey>--<previousBuildKey>.sqlite.zst   §5.4a
rejected/<release>/<buildKey>/report.json        failed gates; the DBs are kept 30 days
logs/<release>/<gameKey>/<attempt>/{server,client}.log.zst
pointers/<release>.json                          current build: keys, schema, content hashes, file sha256/size, commit, builtAt, runner;
                                                 previous: the build keys it replaced (newest first), for `almanac promote`
index.json                                       every pointer, ordered by version (§15.3), plus status and schema
```

**Retention** (`almanac prune`, run by the index job): per release, keep the current build plus the two before it, the raw input behind each of them, and the raw input of the build this commit's run keys name, which may be rejected so far. Packs stay as long as the release stays in the catalog. Estimated cost (unverified): about 27 GB of packs for 20 stables plus about 15 GB of raw input and builds, roughly $0.65/month at R2 storage rates, with free egress (unverified).

### 9.3 What lives where

- **Repository (public):** the git tree holds code, `catalog/`, synthetic fixtures and docs. Its GitHub Releases hold the published databases (§9.4). Pack zips, Mojang files, raw exports and game logs go to the store only.
- **Workflow artifacts:** the exporter jar only (this project's MIT code), passed from the build job to the matrix jobs.
- **Actions cache:** Gradle caches, plus the Mojang 1.7.10 libraries and assets. These are public Mojang downloads, cached on `main`; pull-request runs can restore them, which is fine for public files. Nothing else derived from the game goes in the cache.
- **Actions logs (public):** progress, statuses, counts, the matching fail-fast line and the crash-report header. Full game logs go to `logs/`.
- **Job summaries and failure issues:** counts and gate results only.

### 9.4 Publication

**Public, on this repository's GitHub Releases (owner's decision, 2026-12-22).** `almanac release` keeps one GitHub release per `active` stable release, tagged `data-<release>`:

- **Files:** `gtnh-<release>.sqlite.zst`, `.images.sqlite.zst` and `.changes.sqlite.zst`, byte for byte the store's files. A new build replaces them. Pack zips, raw exports and game logs stay in the private store.
- **Notes:** each file's size and sha256, the build key, and `dataset.notices`: GTNH pack CC BY-NC-SA 4.0, mod licences, and the Mojang disclaimer.
- **When:** the `publish` job of `export.yml`, after `index`. It compares each asset's sha256 with `index.json`, so a run that changes nothing uploads nothing. After `almanac promote`, run `almanac release` or wait for the next export.
- **Safe to interrupt:** a new release stays a draft until its files are up, and the notes are written last.
- **Limits:** a release asset must be under 2 GiB; total size and bandwidth are not limited (GitHub docs, checked 2026-12-22).

**Known licensing gap.** The pack's licence covers what the GTNH team can license. Icons and textures also come from Minecraft and from mods recorded as all-rights-reserved in DreamAssemblerXXL's `gtnh-assets.json` (Thaumcraft, IC2, Botania and others; checked 2026-12-22). The owner chose to publish them, as gtnhplanner.com already does with its datasets and icons.

## 10. Run keys and reruns

`tree(p)` is `git rev-parse HEAD:<p>`. It works in a shallow checkout and changes only when a file under `p` changes.

```
packKey   = sha256("pack\n"   + server.sha256 + "\n" + client.sha256)
gameKey   = sha256("game\n"   + packKey + "\n" + tree(exporter/src/main) + "\n" + exporterBuild
                              + "\n" + tree(packages/harness/src/shape) + "\n" + overridesFor(release)
                              + "\n" + jdkMajor)
localeKey = sha256("locale\n" + gameKey + "\n" + lang)            # only for --verify-locale runs
staticKey = sha256("static\n" + client.sha256 + "\n" + tree(packages/static) + "\n" + translationsCommit)
buildKey  = sha256("build\n"  + gameKey + "\n" + staticKey + "\n" + tree(packages/schema)
                              + "\n" + tree(packages/build) + "\n" + blob(pnpm-lock.yaml))
```

- `exporterBuild` is the blob hash of `exporter/build.gradle.kts`, `dependencies.gradle` and `gradle.properties`. Exporter tests are outside the key.
- `packages/harness/src/shape/` holds what decides what the game sees: `server.properties`, `options.txt`, JVM flags, the mod set and collector limits. Launching, supervision and logging live outside it, so a logging change does not relaunch any game.
- `overridesFor(release)` is the canonical JSON of the `catalog/overrides.json` entries that apply to that release, such as disabled mods.
- Release-id parsing and ordering live in `packages/schema` (`release.ts`), because the builder applies category aliases by release; `packages/catalog` imports them from there.
- `packages/cli`, `packages/store` and `packages/gates` move or judge bytes without changing them, so they are outside every key. A gate change applies to the next build, and `almanac gate --all` re-evaluates published builds on demand.
- `buildKey` covers no other release, so matrix jobs build in any order. The index job derives the cross-release changes afterwards from the `keys.jsonl.zst` files (§5.4a).
- **Plan outcome per release**, compared with `pointers/<release>.json` and the raw objects that exist:

| Outcome | When | Game launches |
|---|---|---|
| `none` | The pointer has this `buildKey`, or `rejected/` has it and `catalog/acknowledged.json` is unchanged since (re-reported in the summary) | 0 |
| `gate` | `rejected/` has this `buildKey`, and the release's acknowledgements hash differs from the one recorded in the rejected report: re-run the gates on the stored DBs and publish if they pass | 0 |
| `build` | Raw input exists for `gameKey` and `staticKey` | 0 |
| `static+build` | Game raw exists, static raw missing | 0 |
| `game+build` | Static raw exists, game raw missing | 1 server + 1 client (+1 client per extra language) |
| `full` | Neither exists | Same as `game+build` |

So a change to the normalizer, the schema or the lockfile rebuilds every release without starting the game. An exporter or harness change relaunches each release once. A new release is the only plan entry after `discover`. `--force` and `--stage` override the plan for dispatch runs.

## 11. Harness

### 11.1 Fetch and unpack

- Sources, in order: `packs/<release>/<sha256>.zip` from the store mirror, then the upstream URL from the catalog. Downloads resume with `Range`, since the host sends `accept-ranges: bytes` (checked 2026-12-20). They stream into sha256 and are compared against the catalog. A mismatch fails with "upstream file changed" and the recorded and new hashes. The owner accepts a re-uploaded file with `almanac mirror <release> --accept-new`.
- The local cache is `$ALMANAC_CACHE/packs/<sha256>.zip`, by default `~/.cache/gtnh-almanac`. Until `almanac mirror` records a hash in the catalog, `packs/urls/<h16 of the URL>` remembers which file a URL gave, so a second fetch reuses it.
- Node's `fetch` honours an HTTP proxy only with `NODE_USE_ENV_PROXY=1`. Set it in a sandbox whose egress goes through a proxy.
- Unpack with `yauzl` into `$ALMANAC_WORK/<release>/{server,client}` (by default `.almanac/work`). The client instance root is the directory holding `mmc-pack.json` and `patches/`. The `.minecraft` game dir is beside them (unverified for every release). The fallback is the oracle's instance-root scoring (`mods` +5, `config` +5, `scripts` +3, start script +8, forge jar +4).

### 11.2 JDK per release

Use the highest LTS in {17, 21, 25} that is ≤ `maxJavaVersion` from versions.json. Every 17+ range starts at 17. The harness finds `java` in `$ALMANAC_JDK_<major>`, then in `$JAVA_HOME_<major>_X64` (actions/setup-java and the runner image), and otherwise downloads the latest Temurin of that major from the Adoptium API into `$ALMANAC_CACHE/jdk/<major>`, checked against Adoptium's sha256.

| `maxJavaVersion` | Releases (checked 2026-12-20) | JDK |
|---|---|---|
| 20 | 2.4.0, 2.4.1, 2.5.0-beta-1 | 17 |
| 21, 24 | 2.5.0-rc-1 … 2.8.0-rc-1 | 21 |
| 25, 26 | 2.8.0-rc-2 … 2.9.3 | 25, with `-XX:+UseCompactObjectHeaders` (wiki recommendation for 25–26) |

Packs use only the Java 17+ zips. The exporter builds with JDK 25 to Java 8 bytecode through Jabel (GTNH convention: "jabel: … compiles to J8 bytecode", checked in HeadlessNH's `gradle.properties` 2026-12-20).

### 11.3 Server

1. Write `eula.txt` (`eula=true`). Write `server.properties` with `online-mode=false`, a free `server-port`, `level-type=FLAT` and `generate-structures=false` to shorten world generation (unverified that GTNH's world providers honour FLAT), `difficulty=0`, `spawn-monsters=false`, `view-distance=4` and `white-list=false`. Write `usernamecache.json` with the client's account: Hodgepodge before 2.7.0 refuses an offline login by a name that Forge's cache lacks, which kept the client of 2.6.0 and 2.6.1 out (checked 2026-12-21).
2. Remove other copies of the exporter from `mods/` and copy in the jar.
3. Take the jar and the `@java9args.txt` argument file from the pack's own `startserver-java9.sh`, so each release launches the way it ships. Launch `java -Xms2G -Xmx5G [jdk25 flags] @java9args.txt -Dalmanac.out=… -Dalmanac.release=… -Dalmanac.exporterTree=… -jar <jar> nogui` with stdin piped. In 2.4.0–2.5.1 the argument file itself ends in `-jar <jar>`, so the command adds none.
4. Wait for `server/ready`, then `server/done` (server collectors), and keep it up until the client side finishes. Then write `stop` to stdin.

### 11.4 Client

0. **Reuse first — settled 2026-12-21: own launcher.** The spike read DAXXL `modpack-test.yml` @ `06619cdf`, prism-bootstrap @ `3ace5a07` (tag 1.0.3) and HeadlessNH @ `4eea6e6`. prism-bootstrap only writes `launch.argv`/`launch.env` and launches nothing; it has no licence; it downloads into each instance with no shared cache; and it checks sha1 only, with no fallback hosts. HeadlessNH drives the GUI to Direct Connect on a hardcoded address and would fight our ClientDriver, so it must not be installed. Taken from upstream: `GALLIUM_DRIVER=llvmpipe`, `ALSOFT_DRIVERS=null`, and an isolated `XDG_DATA_HOME`.
1. The fallback launcher is ported from alu `tools/client` (Prism patch order) and oracle `prepare-forge-client-launch.mjs` (fallback hosts). It reads the component order from `mmc-pack.json`, then each `patches/<uid>.json` (`mainClass`, `libraries`, `+jvmArgs`, `+tweakers`, `minecraftArguments`). The main class and arguments come from the patches; nothing is hard-coded.
2. The client jar, asset index and libraries come from the pack's own patches: `patches/net.minecraft.json` ("Minecraft with LWJGL3") names `mainJar` (sha1 `e80d9b3b…`) and `assetIndex` (`1863782e…`, 686 entries, 674 unique objects, 112,396,854 B). Mojang's 1.7.10 version JSON lists LWJGL 2.9.1, which must not reach the classpath with lwjgl3ify, so piston-meta is only the fallback when no patch names them. Libraries are fetched from the patch URL (every 2.9.3 library has `downloads.artifact` and a sha1), then `nexus.gtnewhorizons.com/repository/public/`, `maven.minecraftforge.net`, `libraries.minecraft.net` and `repo1.maven.org/maven2`, each under the path of the patch URL and then under the library's own. A host that is busy (429, 5xx) or drops the connection is asked again only after the others, with waits of 1, 4 and 16 s or its `Retry-After`: Maven Central rate-limits runners (checked 2026-12-21). Two libraries of 2.4.0–2.5.1 are on none of those hosts any more, so their GitHub release assets come last: lwjgl3ify's `forgePatches` and launchwrapper 1.15, both byte-identical to the server packs' copies (checked 2026-12-21). A component without a patch file comes from `meta.prismlauncher.org`. Everything is verified by sha1, downloaded by hash, and cached under `$ALMANAC_CACHE/mojang`, shared across releases. LWJGL 3 natives are ordinary `*-natives-linux` classpath jars that LWJGL extracts itself (into `<instance>/natives`). The main class comes from the last component, so with lwjgl3ify it is RetroFuturaBootstrap's `MainStartOnFirstThread`, not launchwrapper (checked 2026-12-21).
3. Use an offline account: name `almanac`, UUID = Java's `UUID.nameUUIDFromBytes("OfflinePlayer:almanac")`, an md5 with the version-3 and variant bits set, which is what an offline server derives (`97cd71daabc331aea8d20690af8ce541`), `--userType legacy`. `options.txt` is merged with `lang:en_US`, `renderDistance:2`, `soundCategory_master:0.0`, `pauseOnLostFocus:false`, `fullscreen:false`, `maxFps:20`, `snooperEnabled:false`; the 2.9.3 client zip ships none.
4. Before launch, move the mods listed in `catalog/overrides.json` `disableMods` to `mods/.disabled-by-almanac/`. The side follows the DreamAssemblerXXL manifest's `side` field: a `CLIENT` mod leaves only the client, and any other mod leaves both server and client, so the FML handshake sees matching mod lists. The candidates carry no recipes and break headless starts: Opis and CraftPresence, which alu removed to start its client (alu `docs/PACKDATA.en.md`, How to export), and VisualProspecting (oracle, main-menu runs only).
5. Launch with `xvfb-run -a -f <tmp>/Xauthority -s "-screen 0 1280x720x24"`. xvfb-run passes the auth path unquoted, so it must contain no spaces, and the harness removes it itself. Set `LIBGL_ALWAYS_SOFTWARE=1`, `GALLIUM_DRIVER=llvmpipe`, `ALSOFT_DRIVERS=null`, and `XDG_DATA_HOME=<instance>/xdg-data`; without that, lwjgl3ify writes a `.desktop` file into `~/.local/share/applications`. Use `-Xms2G -Xmx7G` and `-Dalmanac.join=127.0.0.1:<port>`. The client stops with SIGTERM, then SIGKILL after 15 s, so Xvfb can remove its lock. The exporter joins from the title screen itself, because the game's `--server` argument "trips over Forge in this version" (alu). 2.9.3 reaches its main menu 69–81 s after launch with llvmpipe on a Ryzen 7 5800X (Mesa 25.2.8, OpenGL 4.5 core).

### 11.5 Supervision

| Phase | Limit (default, tunable in `packages/harness/src/limits.ts`) |
|---|---|
| Server `ready` | 15 min |
| Server `done` | 45 min |
| Client `done` | 120 min |
| Extra-language client | 30 min each |
| Server stop | 3 min, then SIGKILL |

- Fail fast when a log line matches the oracle's patterns (`Fatal errors were detected during the transition`, `Minecraft ran into a problem! Report saved to:`, `---- Minecraft Crash Report ----`, `Caught exception from`).
- Restart a side once on exit 134/137 or an OOM pattern. A client restart reuses the running server.
- Run each JVM in its own process group with `setsid` and kill the group on timeout.
- The console shows phase transitions and per-collector counts. Full logs go to `logs/` in the store.

### 11.6 Runner budget (unverified until M3/M5 measure it)

- **Measured on a GitHub-hosted `ubuntu-24.04` runner for 2.9.3, server side (M3, 2026-12-21, export run 50697890970):** the 546 MiB server pack downloaded and unpacked, `ready` after 96 s, server collectors 2 s, peak RSS 3.14 GiB, and the whole release job 5 min 11 s. The runner image provided JDK 25 through `JAVA_HOME_25_X64`. The counts matched the local run exactly.
- **Measured locally for 2.9.3, server side (M3, 2026-12-20, Ryzen 7 5800X, Temurin 25.0.5.1, 5 GB heap):** `ready` after 34–60 s, server collectors 2 s, peak RSS 2.95–3.58 GiB, the whole `almanac export` 217–243 s including the build. Output: 296 mods, 1,474 fluids, 56,334 ore names, 186,987 GT records, 57,924 crafting and 9,676 smelting recipes. That built 250,262 recipes in 168 categories and 54,197 items.

- 4 vCPU and 16 GB: a 5 GB server heap plus a 7 GB client heap is planned. For reference, the oracle exported with a 6 GB heap and alu's client used 8 GB; upstream's smoke test (boot only) runs a 2 GB server and a 3.4–4.4 GB client on the same runner type. If peak RSS leaves no headroom, the order of fallbacks is: a 4 GB server, then singleplayer (Q1).
- Disk (unverified): about 1.3 GB of zips, about 3 GB unpacked, about 0.3 GB of Mojang files, and 0.5–1 GB of raw input and databases per release, against about 19 GB free. Delete `/usr/local/lib/android` (about 10 GB) when the free space falls under 10 GB.
- Time: alu's docs give about ten minutes for an export on the maintainer's machine, which has a GPU (alu `brain/README.en.md`); its script docstring says about a quarter of an hour. llvmpipe and a cold start make an estimate of 60–120 minutes per release (unverified).

### 11.7 Local runs

The same commands. Set `ALMANAC_DISPLAY` to use a real desktop (the owner's GPU box), or install Xvfb. When a package install needs `sudo`, print the command for the owner, for example `sudo apt-get install -y xvfb libgl1-mesa-dri libegl1 libegl-mesa0 xauth`. Local runs write to the `file:` store. Published builds come from CI, which keeps the renderer uniform for icons.

## 12. Exporter mod

### 12.1 Layout

```
exporter/
  settings.gradle.kts, build.gradle.kts, gradle.properties, dependencies.gradle,  # GTNH template as in alu mod/: settings plugin
  repositories.gradle, gradlew                                                   # 2.0.33, blowdryer 0.2.2, Gradle 9.7.1, Forge 10.13.4.1614
  src/main/java/io/github/igoforth/almanac/
    AlmanacMod.java          @Mod(modid = "gtnhalmanac"), does nothing unless -Dalmanac.out is set
    run/Run.java             lifecycle, ready/done markers, run.json, watchdog
    run/Collector.java       interface: id(), side(), present(), collect(Sink)
    out/JsonlSink.java       gzip JSONL writer with .part + rename; NbtJson (typed NBT §6.1)
    reflect/Reflect.java     cached reflective access; vanilla/Forge members by MCP and SRG names
    server/…                 registry collectors (§12.3)
    client/…                 ClientDriver (join, readiness), view collectors (§12.4), Hover, IconRenderer
  src/test/java/…            JUnit for pure code: NbtJson, Reflect name resolution, slot mapping
```

Compile against Forge, plus `compileOnly` NotEnoughItems (alu pins `2.8.171-GTNH:dev`, with `transitive = false`). GT is reached through era adapters (§12.6): each era is its own source set compiled `compileOnly` against that era's GT dev jar (`transitive = false`), so the rework-era adapter reuses the oracle's typed code (`GtnhCalcOracleExporter`) rather than rewriting it as reflection. An adapter's classes are loaded only when its marker class is present. Everything else is reached by reflection: StructureLib, Chisel, Thaumcraft, Forestry, IC2, kubatech, BlockRenderer6343 and ChromaticTooltips. The jar contains only this project's classes.

### 12.2 Lifecycle and properties

- Properties: `almanac.out`, `almanac.release`, `almanac.exporterTree`, `almanac.join` (client), `almanac.only` (comma-separated collector ids), `almanac.lang` (client, matching `options.txt`; `en_US` except in `--verify-locale` runs), `almanac.icons.size` (default 32), `almanac.limit.<collector>` (seconds).
- Server: on `FMLServerStartedEvent`, write `ready`, then run the server collectors on a non-daemon worker thread and write `run.json` and `done`. Keep the server running for the client.
- Client: the tick-driven driver (alu `ExportClient`) joins from the title screen. It waits for `NEIClientConfig.isLoaded`, `ItemList.loadFinished`, a handler count stable for ≥600 ticks, and ≥1200 ticks in the world. NEI before 2.7.0 builds its item list only when the first container screen opens, so once the plugins are loaded and the pages are stable without a list, the driver opens and closes the inventory once (2.4.0–2.6.1 waited 30 min without it, checked 2026-12-21). It runs the collectors on a worker thread and hands GL work to the client thread. It writes `run.json` and `done`, then calls `mc.shutdown()` with a 90 s watchdog.
- Every collector runs inside `catch (Throwable)`. The status is `absent` (mod or class missing), `failed` (threw before writing a row), `partial` (hit its time limit, or wrote rows and then hit an error; the notes say which), or `complete`. A record the contract cannot hold (a fluid stack with NBT, a meta above 32767, a chance above 10000) is skipped and counted in the notes. A failure that stops one record costs only that record. A failed collector leaves the others running.

### 12.3 Server collectors

| Id | Reads | Milestone |
|---|---|---|
| `mods` | `Loader.instance().getModList()` with versions | M3 |
| `fluids` | `FluidRegistry` | M3 |
| `oredict` | `OreDictionary.getOreNames/getOres` | M3 |
| `gregtech-maps` | `RecipeMap.ALL_RECIPE_MAPS`, `GTRecipe` fields, catalysts from `GregTechAPI.METATILEENTITIES` (era adapters, §12.6). Every recipe metadata entry goes into `extra` under GT's own identifier: ints, bools, strings and enum names as they are; items as `<registry>@<meta>` (plus `+nbt`); `Materials` as `mName`; floats and doubles as `toHexString`, which every JDK spells the same; fluids as `<name>*<amount>`; a radiation need as its sieverts under `SIEVERT`, with `SIEVERT.exact` true when the machine must have exactly that much. Arrays and other data objects are skipped and counted. A non-item `mSpecialItems` keeps the recipe, stays out of `in`, and is recorded as `extra.special_class`. A slot the contract cannot hold becomes `null`, with a note naming the map and the reason. Catalyst deprecation is read from class bytes, because GT's `isDeprecated()` builds client-only tooltips | M3 |
| `crafting` | `CraftingManager` (shaped, shapeless, ore variants; width and height through MCP+SRG names; ore inputs resolved to names by list identity with `OreDictionary.getOres(name)`, then by an exact member match (unverified technique)) | M3 |
| `smelting` | `FurnaceRecipes.smelting()` | M3 |
| `chisel` | `CarvingUtils` | M5 |
| `thaumcraft` | `ThaumcraftApi.getCraftingRecipes()`: arcane, crucible, infusion and infusion enchanting; and `objectTags` with bonus aspects as `essentia-smelting`. Aspects, research and instability go in `extra` (`aspect.<tag>`). The builder keeps essentia only for items another source has | M8 |
| `forestry-bees`, `ic2-crops`, `cropsnh-crops`, `kubatech-mobs` | The mods' registries by reflection, one record per entry. An IC2 card computes its drop in code, often at random, so IC2 crops carry no drops. Bees carry the species' default princess (`in` 0) lifespan in cycles and speed (1/10000), which is not multiplied into the chances. `jubilance` names the class of the rule that lets a bee's specialties come out; `JubilanceMegaApiary` means only a Mega Apiary gives them. CropsNH crops carry the seed, soil and block under it (`in` 0, 1, 2, so an absent one leaves a gap), growth cycle ticks and the pack's growth multiplier (1/10000); `growth_duration` is in growth points, and `requirements` holds NEI's own sentences. gtnh-planner's bee and crop maths read these facts. A CropsNH weight of 10000 or more always drops, as in `TileEntityCropSticks.harvest`. A mob drop's conditions are the mod's class and field values, because their text exists only on a client | M8 |
| `gregtech-veins` | `DimensionHelper`, `GT5OreLayerHelper`, `GT5OreSmallHelper`, `GT5UndergroundFluidHelper` in `gtneioreplugin.util`, by reflection; the collector fills the helpers itself, because only NEI does so otherwise (2.9.3, checked 2026-12-21; older releases unverified) | M8 |
| `gregtech-overclocks` | `OverclockCalculator` by reflection, once per distinct input. Rules by map, from the oracle: `ebf-heat`, `pyrolyse-coil`, `cracker-coil`, `perfect` (large chemical reactor), else `standard` | M8 |

### 12.4 Client collectors

| Id | Reads | Milestone |
|---|---|---|
| `mods` | Client mod list | M5 |
| `nei-items` | NEI `ItemList` in order, with NBT | M5 |
| `names` | Display names of items and fluids in the run's language, each with `getUnlocalizedName(stack)` (items) or `getUnlocalizedName()` (fluids) | M5 |
| `nei-pages` | Every handler: id, class, overlay id, name, mod, catalysts, read mode, truncation | M5 |
| `nei-recipes` | Every page's recipes (GT pages included, for G5), with full permutation lists; fluid displays resolved to names | M5 |
| `structures` | StructureLib in BlockRenderer6343's `TrackedDummyWorld` (alu) | M5 |
| `blocks` | Block colours, light, falling | M5 |
| `tooltips` | Plain/Shift/Ctrl hover capture through `Hover` (alu), ChromaticTooltips by reflection | M5 |
| `icons`, `fluid-icons` | FBO renders on black and on white, giving alpha (alu); GL state saved and restored per icon, GT tint, cell compositing (oracle); blank/magenta/checkerboard reported as gaps | M5 |

### 12.5 Languages

- English (`en_US`) is the full export from the game, with `names.source = 'game'`.
- Every other language in the release's `languages` list (empty by default; `zh_CN` is the first candidate, in M9) resolves statically at build time, from each subject's unlocalized key. Resolution order, first hit wins, and `names.source` records which:
  1. `translations`: the GTNH-Translations overlay for that language, at the commit pinned in the catalog;
  2. `mod-lang`: the mod jar's own `assets/<modid>/lang/<lang>.lang`;
  3. `gregtech-lang`: `GregTech_<lang>.lang` from GTNH-Translations, for GT's generated keys.
- Names that mods build in code have no lookup key (TiC parts and GT material-composed names, for example). They get no row in that language, and `report.json` counts them per mod.
- `--verify-locale <lang>` (dispatch only) runs one extra client launch with `almanac.only=names,tooltips` in that language (keyed by `localeKey`, §10). The build then compares it with static resolution and reports the disagreements per mod. Game-captured names replace static ones only when the owner turns that on for a language.
- Adding a language changes `staticKey` and `buildKey`, never `gameKey`, so no release relaunches the game for it.
- The 2.9.3 client pack ships its own translations: `config/txloader/{load,forceload}/*/lang/<lang>.lang` and `GregTech_<lang>.lang`, for `zh_CN` and nine other languages (checked 2026-12-21, which corrects the 2026-12-20 check; other releases unverified). A release that ships them needs no pinned commit. Translations track the daily dev build through rolling `<lang>-latest` releases, with no per-version tags. For a stable release, the static stage reads the GTNH-Translations commit nearest before the release date (unverified pairing), pinned as `translations` in the catalog entry and recorded in `dataset.translations_commit`. Q6 covers this.
- Quest and guide text in other languages come from the same overlay, read by the static stage.

### 12.6 GT API eras

The oracle compiles against GT `5.09.54.20` and links only to post-rework names (`gregtech.api.recipe.RecipeMap`, `gregtech.api.util.GTRecipe`, `MTE*`). Older packs use `GT_Recipe` and `GT_Recipe_Map` (unverified boundary). `gregtech-maps` therefore holds one adapter per API era, each compiled against its era's GT dev jar (§12.1), and picks it by class presence at runtime. The `rework` era ships in M3 for 2.9.3. Each older era lands in M7, with the boundaries found by bisecting releases, and the boundary releases are recorded in the adapter's source comment.

## 13. CI workflows

All third-party actions are pinned by full commit SHA. Node comes from `.tool-versions` through `actions/setup-node`'s `node-version-file`, which supports `.tool-versions` (checked 2026-12-20). Java comes from `actions/setup-java` (Temurin). Workflows call `pnpm almanac …` and nothing else of substance.

### 13.1 `ci.yml`: pull requests and pushes

- Triggers: `pull_request`, `push` to any branch. Permissions: `contents: read`. No secrets.
- Jobs:
  - `check`: `pnpm check`, `pnpm typecheck`, `pnpm test` on Node 26.
  - `compat`: build the fixture databases on Node 26, then open them and run the view queries on Node 24.
  - `exporter`: `./gradlew build` on JDK 25 with `gradle/actions/setup-gradle` caching, plus JUnit.

### 13.2 `discover.yml`: new releases

- Triggers: `schedule: '17 6 * * *'`, `workflow_dispatch`. Permissions: `contents: write`, `actions: write`. Environment: `store`.
- Steps:
  1. `pnpm almanac discover` (versions.json).
  2. When the catalog changed, `pnpm almanac mirror --missing` (download the upstream zip, record sha256 and size, upload to `packs/`).
  3. Commit `catalog/` to `main` as `catalog: add <releases>`.
  4. `gh workflow run export.yml`. A commit pushed with `GITHUB_TOKEN` starts no new push-triggered run, while `workflow_dispatch` always does (GitHub docs, checked 2026-12-20).
- It also HEADs every catalogued URL and opens an issue when an upstream size or Last-Modified changed.

### 13.3 `export.yml`: reruns

- Triggers: `push` to `main` with paths `exporter/**`, `packages/**`, `catalog/**`, `pnpm-lock.yaml`, `.github/workflows/export*.yml`; and `workflow_dispatch` with inputs `releases` (default `active`), `stage` (`auto`|`game`|`static`|`build`) and `force` (boolean).
- `concurrency: {group: export, cancel-in-progress: false}`. GitHub keeps one pending run, the newest.
- Jobs:
  1. `plan` (environment `store`): `pnpm almanac plan --json` writes the matrix `[{release, outcome, jdk}]`, dropping `none` entries. For `push` events the release set is every `active` release.
  2. `exporter`, when any entry launches the game: Gradle build, then upload the jar as an artifact.
  3. `release`: `uses: ./.github/workflows/export-release.yml` with `strategy: {matrix: <plan>, fail-fast: false, max-parallel: 8}`. A matrix over a reusable-workflow job is supported (unverified). The account-wide limit is 20 concurrent jobs on the Free plan, so 8 leaves room for the owner's other repositories.
  4. `index` (`if: always()`, environment `store`, `issues: write`): `pnpm almanac index` writes the missing `changes.sqlite` files in version order, rebuilds `index.json`, writes the job summary (per-release outcome, counts, gate results, changes against the predecessor), opens or updates an `export-failure` issue per failing release, closes issues for releases that pass, and runs `almanac prune`.
  5. `publish` (after a successful `index`, environment `store`, `contents: write`): `pnpm almanac release` (§9.4).

### 13.4 `export-release.yml`: one release, reusable

- Input: `release`, `outcome`, `jdk`. `timeout-minutes: 300`. Environment: `store`.
- Steps:
  1. Checkout.
  2. Node and pnpm, `pnpm install --frozen-lockfile`.
  3. Temurin `jdk`, when the game is needed.
  4. `sudo apt-get install -y xvfb libgl1-mesa-dri libegl1 libegl-mesa0 xauth` (upstream's list), when the game is needed.
  5. Restore the Mojang cache.
  6. Download the exporter artifact.
  7. Free disk space when needed.
  8. `pnpm almanac export ${{ inputs.release }} --expect ${{ inputs.outcome }}`. The CLI recomputes the plan and stops when it differs from `outcome`, for example when another run published in between. One step runs fetch, game, static, build, gate and publish, so data stays in the job and the store and never goes through artifacts. A dispatch `stage` or `force` input is passed through as `--stage`/`--force`.
- The job fails when gates fail. The previous pointer stays live (§14).

### 13.5 `daily.yml`: newest daily build

- Triggers: `schedule: '41 7 * * 1'` (weekly), `workflow_dispatch`.
- `pnpm almanac discover --daily` resolves the newest release of `GTNewHorizons/GTNH-Daily-Builds` (GitHub's REST API, `GH_TOKEN` for the rate limit) into the catalog entry `daily`: channel `daily`, status `on-demand`, label the upstream tag, for example `daily-2026-12-20+905`. Its packs are the assets `GTNH-daily-<date>+<run>-server-java17-<max>.zip` and `GTNH-daily-<date>+<run>-mmcprism-java17-<max>.zip`; each release also carries `-java8` zips, an `-android-java17-26.mrpack` and a manifest zip (checked 2026-12-21). `versions.json` discovery passes the entry through unchanged.
- `pnpm almanac mirror daily` records the packs' sha256s, so the daily has run keys like any release, and keeps a copy in the store while the tag is current; `index` prunes the packs of earlier tags. The job commits the catalog and dispatches `export.yml` with `releases=daily`. It shares the `catalog` concurrency group with `discover.yml`, since both push `catalog/releases.json`.

### 13.6 Secrets and environments

The `store` environment can deploy only from `main`. It holds `CFFS_GATEWAY_URL`, `CFFS_S3_ACCESS_KEY_ID` and `CFFS_S3_SECRET_ACCESS_KEY`, a cloudflare-fs key scoped to the `gtnh-almanac` bucket. Pull-request runs never see it. `.env.example` lists the same names, the `R2_*` names of the alternative backend, and `ALMANAC_STORE`, `ALMANAC_WORK`, `ALMANAC_CACHE` and `ALMANAC_DISPLAY`.

## 14. Quality gates

`packages/gates` runs after every build. The thresholds are in `packages/gates/thresholds.json`. Exceptions go in `catalog/acknowledged.json` as `{release, gate, subject, reason, untilBuildKey?}`, and each one is reviewed in a PR. A build is published only when every hard gate passes. Otherwise its report goes to `rejected/` and the current pointer stays.

`almanac promote <release> <buildKey>` (dispatch input `promote` on `export.yml`) is the only other way a pointer moves. It points the release at a stored build: either a rollback to an entry in the pointer's `previous` list, or a reviewed promotion of a `rejected/` build, which also writes the matching entries to `catalog/acknowledged.json` in the same commit.

**Baselines.** **S** is the currently published build of the same release. **P** is the published build of `previous_release`.

| Gate | Checks | Kind |
|---|---|---|
| G1 completion | Every side listed in `thresholds.G1.sides`, plus every side that left a `run.json`, wrote `done` with `status: ok`. Every collector is `complete`, or `absent` where its mod is not loaded (`thresholds.G1.collectorMods`), or `partial` only for collectors marked partial-tolerant (`nei-recipes`), with `categories.truncated` set | hard |
| G2 integrity | Raw rows pass zod: 0 invalid rows for registry collectors, ≤0.1% for NEI collectors. `PRAGMA integrity_check = 'ok'`. `foreign_key_check` is empty. No key collisions (§6.4) and no category collisions (§6.3). No runtime numeric ids: no `neiFluidDisplay` or other fluid-display items in slots. `application_id` and `user_version` are set | hard |
| G3 same-release regression (vs S) | Per category, recipes ≥ 99.5% of S, and no category of S missing. Items ≥ 99.9% of S. English name coverage ≥ S − 0.1 pp. Icon coverage ≥ S − 0.5 pp. Tooltip coverage ≥ S − 1 pp | hard |
| G4 neighbour sanity (vs P) | Total recipes within ±15% of P, without the M8 registry families when P was exported without them. At most 5 of P's categories missing. Items within ±10% | hard |
| G5 cross-source | Per GT map, server recipes compared with NEI GT page recipes by comparison key (§6.4); recipes GT hides from NEI (`hidden`) are counted apart and left out. Crafting and smelting counts compared with their NEI pages. Computed by the builder while it reads NEI pages, into `report.crossCheck`; skipped when the client side did not run | report; hard only when NEI has a page for a map with server recipes NEI could show, and drew none on it. GT shows some maps only through another (2.9.3: `gt.recipe.cuttingsaw` through `gt.recipe.fakecuttingsaw`) or not at all; those are notes |
| G6 determinism | Rebuilding the same raw input gives the same `content_hash`. Shuffling the input order gives the same hash | CI test on fixtures (`pnpm test`), plus `almanac export --stage build --verify` on dispatch |
| G7 key stability | When `packKey` equals S's and `user_version` is unchanged: per category, at least 99.5% of S's recipe keys are still present, or 100% when `gameKey` and `staticKey` also equal S's. Added keys are reported, never failed. The categories in `thresholds.G7.volatile` (§6.4) are only reported, unless `gameKey` and `staticKey` equal S's. This is the gate against id churn on a re-export of the same pack | hard |
| G8 consumer compatibility | The release job checks `application_id` and `user_version` and runs the §5.5 view queries on the built DB. The CI `compat` job opens fixture DBs built from the same DDL under Node 24 `node:sqlite` | hard |

The summary for every build also lists keys gained and lost per category against S and against P, so an exporter change shows its effect.

## 15. Release catalog and support policy

### 15.1 Catalog entry (`catalog/releases.json`, sorted by version)

```json
{
  "id": "2.9.3", "label": "2.9.3", "channel": "stable", "line": "2.9",
  "date": "2026-12-13", "maxJava": 26, "jdk": 25, "status": "active", "reason": null,
  "server": { "url": "https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_17-26.zip", "size": 572786303, "sha256": "…" },
  "client": { "url": "https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_17-26.zip", "size": 754596395, "sha256": "…" },
  "manifest": "DreamAssemblerXXL@<commit>:releases/manifests/2.9.3.json",
  "translations": "GTNH-Translations@<commit nearest before the release date>",
  "languages": []
}
```

- `id` is normalized to lowercase with hyphenated stages: `2.5.0-RC1` → `2.5.0-rc-1`, `2.9.0-RC-1` → `2.9.0-rc-1`. `label` keeps upstream's spelling.
- A label that is not a version (`April fools 2025`) gets a slug id (`april-fools-2025`), `channel` and `line` `null`, and status `excluded`; it sorts after every version, by id. Such a pack has no place in the release order, so no override can make it `active`.
- Every entry has every key. Values not known yet are `null`: `size` and `sha256` until `almanac mirror`, `manifest` and `translations` until they are pinned, `reason` while `active`.
- `channel` comes from the version string: no suffix means `stable`, and `-beta-N`/`-rc-N` means `beta`. So 2.4.1 is stable, even though the site labels it "Beta release" and serves its files from `betas/`.
- URLs are copied from versions.json, never rebuilt from a pattern; the Java suffix changes per release (`17-20` … `17-26`). `catalog/overrides.json` holds the reviewed corrections: the 2.5.0-RC1 URLs 404, and the real files are named `2.5.0-RC-1` (checked 2026-12-20).
- `sha256` is filled by `almanac mirror`, since upstream publishes no hashes and its ETags are multipart, not MD5. A rediscover keeps the recorded `size`, `sha256`, `manifest` and `translations`, even when an upstream URL changes: discover reports the change, and `mirror` then compares the new file with the recorded hash.
- A release that versions.json stops listing stays in the catalog as recorded, and discover reports it.
- `catalog/overrides.json` is keyed by release id: `{enabledFrom, releases: {<id>: {server?, client?, note?, status?, reason?, languages?}}, disableMods: [{mod, reason}]}`. A URL correction needs a `note`; a forced status (`pending`, `on-demand` or `excluded`, never `active`) needs a `reason`. `languages` comes only from here.
- `manifest` pins the DreamAssemblerXXL manifest (mod list and `side` per mod, used for reports and §11.4). `translations` pins the GTNH-Translations commit the static stage reads.
- Every status other than `active` carries a `reason`, and `index.json` repeats it, so consumers see a gap with its cause.

### 15.2 Policy

| Status | Meaning | Who |
|---|---|---|
| `active` | Exported automatically and rerun on every exporter, normalizer or schema change; gated | Every stable x.y.z ≥ `enabledFrom`, plus every beta/RC of a line with no stable yet |
| `pending` | Not exported automatically; a build it already has stays in the index and downloadable | Stables older than `overrides.enabledFrom` |
| `on-demand` | Built only by `workflow_dispatch`; never rerun automatically; the build is kept | Betas/RCs whose line has shipped x.y.0 |
| `excluded` | Not built; the reason is recorded | April Fools 2025 (`april-fools-2025`), and any label that is not a version |

- **Automatic exports start at 2.9.0** (the owner dropped work on 2.4.0–2.8.4, 2026-12-21). 2.7.0–2.8.4 keep their earlier builds; 2.4.0–2.6.1 have none.
- **How far back the catalog goes: 2.4.0.** It is the oldest pack on `downloads.gtnewhorizons.com` and the oldest with a Java 17+ variant. 2.1.2.0–2.3.7 have no official zips (every pattern 404s). They could only be assembled from DreamAssemblerXXL manifests (`releases/manifests/old/` at `fb179da7`) plus third-party jars with unclear redistribution, on Java 8. They stay out of the catalog. That route is a separate project decision.
- **Betas/RCs:** a new pre-release is `active` while its line has no stable. When x.y.0 ships, the line's pre-releases become `on-demand`, and their last builds stay published with their schema.
- **Dailies:** the newest GTNH-Daily-Builds release, exported weekly into the rolling `daily` slot, and only that slot is kept. Upstream keeps about two weeks of dailies (19 releases on 2026-12-20). Its S baseline is the previous `daily` build, judged with the G4 thresholds in place of G3, because dailies move week to week. Its P is the newest stable, so `changes.sqlite` shows what the dev build adds since the last stable.
- **Experimental builds:** out of scope. They exist only as DAXXL Actions artifacts with 1-day retention and need a GitHub login.
- **Counts on 2026-12-20:** versions.json has 44 entries: 20 stables (2.4.0, 2.4.1, 2.5.0–2.5.1, 2.6.0–2.6.1, 2.7.0–2.7.4, 2.8.0–2.8.4, 2.9.0–2.9.3), 23 betas/RCs (all `on-demand`, since every line has shipped) and April Fools. `enabledFrom` starts at `2.9.3`. It moves down as M7 lands era adapters, until all 20 stables are `active`.

### 15.3 Order and predecessor

Version order is `(major, minor, patch, stage, n)` with stage `beta < rc < stable`. The `previous_release` of a stable is the nearest lower stable. For a beta/RC it is the nearest lower release of any channel. For `daily` it is the newest stable. `index.json` is always in version order.

## 16. Consumer contract

- **Download:** anyone can take the files from GitHub Releases (§9.4).
- **Pull:** `almanac pull <release> [--images] [--changes] --out <path>`. It needs the store's credentials; cloudflare-fs keys are scoped per bucket but are not read-only yet, so consumers run it where a pipeline key already lives (see the packdata bridge below) until a read-only key exists. It reads `index.json`, downloads `data.sqlite.zst`, checks the sha256 recorded in the pointer, decompresses to `<path>.part`, then renames. The brain host runs this from its deploy script.
- **Open:** read-only, with `new DatabaseSync(path, { readOnly: true })` (works on Node 24.22.2, checked 2026-12-20). Check `PRAGMA application_id = 1196707400` and a known `user_version` before querying.
- **Persist** `kind:key` and recipe keys; they are valid across rebuilds and across releases while the recipe is unchanged. `recipe_changes` in `changes.sqlite` maps a persisted key to its successor.
- **Read completeness** from `collectors` and `categories.truncated`. A missing domain shows as an `absent`/`partial` collector, never as silently empty tables.
- **Packdata bridge** (M6): `almanac emit packdata <release> [--name-lang <lang>] --out DIR` writes alu's current `brain/packdata/*` files from a release's databases, in the shape of alu `docs/PACKDATA.en.md`. The brain switches data source with no code change. This is the first real data the live brain gets: on 2026-12-20 its 2.9.3 instance had only `guide.jsonl` (alu session, checked 2026-12-20).
  - The format's `name` field is the brain's display language (Chinese upstream), and `en` is written only when it differs. `--name-lang` picks the language for `name`, with en_US fallback, and defaults to `en_US` until M9 brings zh_CN. Every `name` in one emitted set uses one language, because the brain joins fluids between items and recipe `fin`/`fout` by name.
  - English-only fields the format lacks (for example `en` on handlers, structures or carving groups) may be added; the brain's loaders ignore unknown keys.
  - **As built (M6, 2026-12-21, `packages/packdata`):** one module per file, with a strict zod contract per file and `checkPackdata` for the rules that span files.
    - GT pages are keyed by their recipe map. Registry crafting splits into NEI's shaped and shapeless handler classes; smelting is the furnace handler.
    - Fluids are in `fin`/`fout` on every page. Additive fields: `key`, `alt` (all alternatives of a GT fluid input), and `chance` on fluid outputs.
    - GT hidden recipes are left out, as alu does.
    - Items follow NEI order, then the items NEI lists only with NBT.
    - `generatedAt` in `icons.json`/`atlas.json` is a digest of the image content, so re-emits are byte-identical and the panel's cache changes only when the pixels do.
    - On 2.9.3, alu's two real-packdata tests pass, and the brain loads every file without warnings: 45,369 items, 299,544 recipes on 365 pages, 334 machines, 330 Chisel groups, 36,611 tooltips, 3,798 quests, 721 guide pages. `recipes.jsonl` is 120 MB with `any` uncapped; an emit takes ~12 s.
  - **Data the brain uses that a build does not have yet:**
    - NEI page titles: the builder keeps NEI page names only for the key slug, so handlers fall back to keys;
    - GT recipe categories within a map: nine NEI pages such as macerator recycling merge into their map;
    - the catalysts of the crafting and furnace NEI pages;
    - names for the 15,311 items NEI does not list;
    - the NEI list position of NBT stacks.
  - Constraints from the brain's loaders and persisted state (alu session, checked 2026-12-20 at alu `feat/claude-code`):
    - **Recipe keys go in an additive `key` field.** `recipes.jsonl` `h` is the handler key, not a recipe id. Rows are sorted by recipe key, so a recipe's line number (`ref`) stays stable across re-emits of one release. Across releases, `RecipeMark` falls back to the handler key plus the sorted slots.
    - **`handlers.json` `key` follows alu's rule exactly.** GT pages use the recipe category name, and other pages use the handler class name. Duplicates get `#2`, `#3`. Persisted methods store these keys.
    - **The name language is fixed per deployment.** Persisted `same` methods store page names.
    - **`items.jsonl`, the icon sheets and `tooltips.jsonl` come from one item ordering.** Icon n is line n of items.jsonl. `itemsSha1` is the sha1 over `"<id>/<meta>\n"` per line, computed exactly, or the brain drops tooltips and icons as mismatched.
    - **`any` lists are uncapped.** Choice slots get complete "used by" postings that way, and the display caps itself at 12. If `recipes.jsonl` grows past about twice its current ~100 MB, the fallback is to cap only ore-slot `any` lists at 12 with `more`; choice slots stay uncapped.
  - **Where it runs** (alu session, 2026-12-21): on the owner's machine, from a checkout of this repository with `pnpm install` alone. That means no Java and no game: only `almanac pull` and `almanac emit packdata`, with the store key that already lives in `.env` there. alu's `tools/deploy` then rsyncs the emitted directory to the brain host and restarts the brain, so the production game server holds no store credential. The emitter writes the release, build key and content hash into `meta.json` and its summary, so a deploy can skip the rsync when the host already has that build.
  - The emitter writes only the files it has data for, and its summary lists the files it skipped and why (for example "no client export in this build"). It never writes an empty placeholder: the brain's loaders treat a missing file as absent but an empty one as present (alu session, checked 2026-12-20). So a build with only static data can already give the live brain its quest book, guide and textures.
- **First consumer, the alu brain** (work in the alu repository, M10, after the bridge): replace the `brain/src/packdata/*` loaders with SQL over §5.5 views. Recipe `ref` becomes the recipe key, which also gives the planner a stable binding instead of its recipe-signature snapshot. Fluids come from `fluids`, icons from `images.sqlite`, quests and guide from the M6 tables. English is the primary language, with `names.lang = 'zh_CN'` added when M9 lands.

## 17. Open questions

Each has a working default. The milestone named settles it with a measurement.

| # | Question | Default | Settle in |
|---|---|---|---|
| Q1 | One JVM in singleplayer instead of server + client? Upstream's HeadlessNH drives `SINGLEPLAYER`, `MULTIPLAYER` and `COMBINED` modes with marker files in its CI (checked at `4eea6e6`). One client zip and one heap, but the registry would come from the client pack's config | Dedicated server + joined client | M5: compare registry-collector output both ways on 2.9.3 |
| Q2 | Do a 5 GB server and a 7 GB client fit in 16 GB with llvmpipe? | Yes (unverified) | M5: measured locally 2026-12-21 on a full export of 2.9.3: server peak RSS 3.23 GiB, client 9.93 GiB (the 7 GB heap plus native, Mesa and textures), ~13.2 GiB together. It fits a 16 GB runner with little headroom; confirm on CI |
| Q3 | Icon correctness and throughput under llvmpipe (alu only ever rendered on a GPU) | Settled 2026-12-21: 56,008 of 56,037 item stacks drawn at 32 px in 31 s (49,798 distinct PNGs; 19 blank, 6 magenta, 4 checkerboard), plus 1,469 of 1,474 fluids | M5 |
| Q4 | Which releases bound each GT API era? | Bisect | M7 |
| Q5 | Does every NEI version from 2.4.0 on expose a handler id? | 2.8.178 (2.9.3) has `IRecipeHandler.getHandlerId()`, but it defaults to the class name, so all GT pages share one. `nei-pages.handlerId` records NEI's own recipe id (`RecipeCatalysts.getRecipeID`: the overlay id, else the handler id), which gives GT pages their map name. Older NEI versions are checked in M7 | M7 |
| Q6 | Pairing GTNH-Translations with stable releases | Nearest commit before the release date | Dropped with M9 |
| Q7 | Daily asset names on GTNH-Daily-Builds | Settled (2026-12-21): `GTNH-daily-<date>+<run>-{server,mmcprism}-java17-<max>.zip`, §13.5 | M7 |
| Q8 | Public access to the databases | Settled 2026-12-22: all three files on GitHub Releases (§9.4) | Owner |
| Q9 | Derived machine-config tables from tooltips, and the replayed formulas (EEC drops, sparge) | Left out | After M8 |
| Q10 | Which registry names belong on the NBT identity allowlist (§6.1) | NEI-listed stacks plus a seed list; extend from the build's multi-NBT report | M5 |
| Q11 | Is the bigram `search_cjk` table (§5.3) good enough for CJK search | Bigrams plus single characters | Dropped with M9 |
| Q12 | A derived `history.sqlite` (key → first/last release) | Not built | After M7 |
| Q13 | Does upstream's prism-bootstrap + HeadlessNH stack carry our jar, properties and join? | Settled 2026-12-21: no; own launcher (§11.4 step 0) | M5 spike |
| Q14 | Does the oracle's AE2FC NEI stub shim apply to any release? | Apply only when a mod references `com/glodblock/github/nei/object/IRecipeExtractor` and no jar provides it | M5/M7 |
| Q16 | Should NEI crafting pages fill in for crafting classes the registry reader cannot read (2.9.3: 2,304 dynamic NBT recipes, 155 AE2, 66 Blood Magic, and a tail)? The alu brain reads those from NEI today | Registry only; the gap is counted in the collector notes | M5: G5 measures the gap, then decide between per-class readers and an NEI fallback keyed by comparison key |
| Q17 | Some fluid colours depend on GT++ startup order. On 2.9.3, `molten.incoloy020` came out 16777215 (white) in some exports and 14923434 in others, and `molten.incoloyma956` behaved the same way. The value is stable within a run, so reading it twice does not help. The `fluids` table hash, and with it `content_hash`, can therefore differ between two exports of the same pack, while recipe keys do not | Keep the value as the game reports it; per-table hashes in `report.json` show which table changed | M4: the no-op publish compares `content_hash` exactly, so a build that differs only in `fluids` is published as a new build. G7 compares recipe keys only, so this does not affect it. Revisit if it flaps in practice |
| Q15 | Does `level-type=FLAT` shorten GTNH server boot? | Settled 2026-12-20: with FLAT and a fresh world, 2.9.3 reaches `ready` in 34–60 s locally (Ryzen 7 5800X; 60 s cold, 34–36 s warm); not compared against a default world | M3 |

## 18. Build order

Each milestone ends with `pnpm check && pnpm typecheck && pnpm test` green locally and in `ci.yml`, plus the "done when" below.

### M1: scaffold and catalog (one sitting, no game, no store)

**Create:**
- Root files: `package.json`, with scripts `almanac` (build, then run `packages/cli/dist/main.mjs`), `build`, `dev`, `lint`/`lint:fix`, `format`/`format:fix`, `check`/`check:fix`, `typecheck`, `test` and `test:e2e`, plus `engines.node >=26` and `packageManager: pnpm@<latest>` (pnpm 12.16.1 is installed locally, checked 2026-12-20).
- `pnpm-workspace.yaml`: `packages/*`, a `catalog:` with zod v4, commander, vitest, tsdown, typescript, @types/node and @biomejs/biome, and `allowBuilds:`.
- `.tool-versions` with the newest Node 26 that `asdf latest nodejs 26` reports (26.15.1 on 2026-12-20, unverified as installed; the `node:sqlite` checks in this document ran on 26.13.0 and 24.22.2).
- `tsconfig.base.json` per workspace conventions, Biome per `ai_polymarket/biome.json`, and `vitest.config.ts`.
- `.gitignore`: `node_modules`, `dist`, `.almanac/`, `exporter/build`, `exporter/.gradle`, `.env`, and `!.env.example`.
- `.env.example`, `LICENSE` (MIT), and `NOTICE` (the two upstream MIT notices).
- `.claude/settings.local.json` with a read-only allow list: `rg`, `fd`, `ls`, `cat`, `pnpm check`, `pnpm typecheck`, `pnpm test`, `pnpm almanac plan`, `mcp__github__get_file_contents`, `mcp__github__list_releases`, `mcp__github__get_latest_release`, `mcp__github__list_commits`, and the sandbox on.
- `packages/catalog`: zod schema for versions.json, release-id parsing and ordering, channel rule, JDK rule, policy and status, and a merge with the existing catalog that keeps recorded sha256 and size.
- `packages/cli`: commander with `discover [--from <file>]` and `catalog` (prints a table).
- `catalog/overrides.json` (`enabledFrom: "2.9.3"`, the 2.5.0-RC-1 URL fix, `april-fools-2025` excluded, `disableMods`), plus the generated `catalog/releases.json`.
- `.github/workflows/ci.yml` (the `check` job).
- `docs/STATUS.md`: milestone, what landed, measurements, next step.

**Tests** (synthetic `tests/fixtures/versions.sample.json` with unordered keys, an RC1 typo, April Fools, 2.4.1 under `betas/`, and an entry with `maxJavaVersion` 20 and one with 26): id normalization, version order, channel, JDK choice, status assignment, deterministic catalog output, and sha256 kept across a rediscover.

**Done when:** the fixture tests pass; `pnpm almanac discover` against the live versions.json writes every entry with a status (on 2026-12-20 that was 44 entries: 2.9.3 `active`, 19 stables `pending`, 23 `on-demand`, 1 `excluded`; a newer upstream release changes the counts, not the rule); running it twice gives byte-identical output; and CI passes on GitHub.

### M2: schema, identity, builder on fixtures

- `packages/schema`: the §5.2 DDL, zod raw schemas for `mods`, `fluids`, `oredict`, `gregtech-maps`, `crafting`, `smelting`, `nei-items`, `names`, `nei-pages` and `nei-recipes`, identity functions (§6), and NBT canonicalization.
- `packages/build`: raw directory → `data.sqlite` and `keys.jsonl.zst`, the §4 source table, aliases, dedupe into `copies`, content hash (§5.7), and `changes.sqlite` from two key files.
- `almanac build <raw> --out` and `almanac dump`.
- Golden tests for every key form. G6 shuffle test. `compat` job (Node 24 opens the fixture DB).
- **Done when** the fixture builds deterministically, the measured size per 10k fixture recipes is recorded here, and the `compat` job passes.

### M3: harness and server export of 2.9.3

- `packages/harness`: fetch (resume, sha256, cache), unpack, JDK rule, server launch from the start script, supervision.
- `exporter/`: Gradle template, lifecycle, `JsonlSink`, `NbtJson`, `Reflect`, and the M3 server collectors from §12.3.
- `export.yml` with dispatch only, using a `file:` store in the runner's temp directory. The job summary shows counts, and nothing is uploaded.
- **Done when** a dispatch run for 2.9.3 finishes with every M3 collector `complete`, its build passes G1/G2, and boot and export times plus peak RSS are recorded in §11.6.

### M4: store, publish, gates, automatic reruns

- `packages/store` (`file:`, `r2:`), pointers, `index.json`, `prune`, and `mirror`.
- `packages/gates` G1–G4, G7 and G8, plus `almanac promote` (rollback and reviewed promotion).
- `plan`, full `export.yml` with `export-release.yml` on push, and `discover.yml`.
- `almanac pull`.
- **Done when:**
  - a push to `main` publishes 2.9.3;
  - a push that changes only `packages/build` rebuilds it with outcome `build` and no game launch;
  - an integration test on the `file:` store, using raw input with one category removed, is rejected by G3. The pointer stays, `rejected/` holds the report, and the index job's issue path, run against a stubbed `gh`, opens an `export-failure` issue.

### M5: client export

- Client launcher, Xvfb, readiness driver.
- Client collectors (§12.4), plus `chisel` on the server.
- `images.sqlite`, the §5.3 M5 tables, G5.
- Settle Q1–Q3, Q5, Q10 and Q14.
- **Done when** 2.9.3's published build has NEI items, English names, every NEI page, structures, Chisel groups, tooltips and icons, with coverage recorded as S for G3.

### M6: static readers

Port `make-packdata.py` `quests`, `guide` and `textures` to `packages/static`. Fill the quest, guide and `block_textures` tables. The readers can be written in parallel with M5, since they need no game.

Then add `almanac emit packdata` (§16). **Done when**, with the packdata emitted from 2.9.3's published build as `brain/packdata`:
- alu's two tests that read real packdata pass: `test/planner-adapter.test.ts` ("real local packdata describes and solves…") and `test/production.test.ts` ("real packdata recipes travel…"). They skip when `brain/packdata/recipes.jsonl` is absent, and alu's other packdata tests run on `make-packdata.py` fixtures, so the rest of the suite proves nothing about the dataset;
- the brain starts, and `src/packdata/index.ts` loads every file without a warning;
- every emitted file conforms to `docs/PACKDATA.en.md`, checked by a test in this repository;
- one `pnpm live:testserver` pass runs on alu's isolated test instance, when one is up;
- the summary lists the counts against the 2.9.0 counts in PACKDATA.en.md, the only baseline: alu commits no packdata.

### M7: backfill and dailies

Activate 2.9.0–2.9.2, then each older line. For each line, add the GT era adapter, fix the aliases, move `enabledFrom` down and land the first green build. Add `daily.yml`. Settle Q4 and Q7. **Done when** all 20 stables are `active` and green. Closed on 2026-12-21 short of that, by the owner's decision: 14 stables are published, and `docs/STATUS.md` lists the limitations.

### M8: remaining registry domains

Thaumcraft, bees, crops, mobs, veins, overclocks. `emit packdata` leaves the Thaumcraft, bee, crop and mob families out, because their NEI pages are in packdata already.

### M9: languages and search (dropped)

The owner decided on 2026-12-21 to keep names in English, so there is no `zh_CN` name resolution, no `search_cjk` and no `--verify-locale` run. §12.5 stays as the design to start from if another language is wanted. Measured on 2.9.3 before the decision: static lookup gives a key-exact Chinese name for 24,800 of 57,519 names (43%), a match by English text for 3,805 more, and nothing reliable for the rest (GregTech machines, Tinkers' Construct, Forestry), so good coverage would need a second client launch per release.

### M10: brain migration (alu repository)

`brain/src/packdata` on `node:sqlite` and the §5.5 views, with planner bindings on recipe keys.
