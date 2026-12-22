# Status

| Milestone | State | Notes |
|---|---|---|
| M1 scaffold and catalog | complete | `ci` green on GitHub (`igoforth/gtnh-almanac`, run 50686216892, 26 s). |
| M2 schema, identity, builder on fixtures | complete | `check` and `compat` green on GitHub (run 50688249567). |
| M3 harness and server export of 2.9.3 | complete | `export.yml` run 50697890970 on ubuntu-24.04: every M3 collector `complete`, the build sound; boot 96 s, 3.14 GiB peak RSS, 5 min 11 s job. |
| M4 store, publish, gates, automatic reruns | complete | 2.9.3 published from cloudflare-fs (run 50708789108); a `packages/build`-only push rebuilt with outcome `build` and no game launch (run 50709863948). |
| M5 client export | complete | 2.9.3's full build (`1c85ebb2`) published by reviewed promotion: G7 caught the expected NBT-identity change against the server-only baseline. |
| M6 static readers and the packdata bridge | complete on our side | 2.9.3 build `c6decaab` (static stage in CI, no game launch); its packdata passes alu's two real-data tests and loads in the brain with no warnings. alu's `live:testserver` pass is theirs to run. |
| M7 backfill and dailies | closed with known limitations | 14 stables are published (2.7.0–2.9.3); only 2.9.0–2.9.3 are `active` since 2026-12-21 (`enabledFrom` 2.9.0). 2.4.0–2.6.1 have no published build, and 2.7.0–2.8.4 fail G7 on a fresh game run. The owner chose to record this and go on (2026-12-21). |
| M8 remaining registry domains | complete for 2.9.0–2.9.3 | The owner dropped further work on 2.4.0–2.8.4 (2026-12-21). |
| M9 languages and search | dropped | The owner keeps names in English (2026-12-21); DESIGN §18 M9 has the measurements. |

## Public downloads (live, 2026-12-22)

The owner chose to publish the databases, images included, on this repository's GitHub Releases (DESIGN §9.4).

- `almanac release` and the `publish` job of `export.yml` keep one GitHub release per active release up to date.
- **First run:** export run 51179471289 rebuilt 2.9.0–2.9.3 from stored raw input with unchanged content, then created the
  four GitHub releases, `data-2.9.0` to `data-2.9.3`.
- **Checked without credentials:** all 12 files are reachable. The three of 2.9.3 match their published sha256, decompress
  with `zstd`, and pass SQLite's integrity check.

## Plan sharing facts: recipe category and output position (published for 2.9.0–2.9.3, 2026-12-22)

Turning a production plan into the in-game planner's format needs two facts about GregTech recipes. Neither is part of a
recipe's key, and `user_version` stays.

- **Category:** table `gt_recipe_categories`, from `GTRecipe.getRecipeCategory()`. NEI finds a recipe by this name, e.g.
  `gt.recipe.category.macerator_recycling`. On 2.9.3, 180,032 of 184,050 GregTech recipes have one, and 75,254 of those
  are in one of nine sub-categories. The other 4,018 are all of `gt.recipe.industrialchisel`, whose recipes state none:
  use the map's name there.
- **Position:** `slots.position`, the index in the game's own list, for the three maps whose outputs are sorted.
- **Unstable recipes:** in the eight stored game runs of 2.9.0–2.9.3, only bee product recipes and the Eye of Harmony
  change their output order. Their `position` is `NULL`.
- **Checked:** 2.9.0 and 2.9.3 rebuilt from stored raw input have the same recipe keys and slots as their published
  builds.
- **Fixed on the way:** the index job pruned the raw input of a build rejected in the same run. The builds of
  2.9.0–2.9.3 published by run 51119108915 have no raw game input for that reason.
- **Published:** export run 51164936444, with no new acknowledgement. 2.9.3 is `ba3b52d2`, and its raw input is stored.

## Planner facts: radiation and bee specialties (published for 2.9.0–2.9.3, 2026-12-22)

The production planner in alu needs two facts the exporter skipped.

- **Radiation:** `SIEVERT` and `SIEVERT.exact` in `gregtech-maps` `extra`. A server run of 2.9.3 exports all 126 values
  that were skipped: 22 of the 100 Bacterial Vat recipes (8 of them exact) and all 104 radiation hatch recipes. A vat
  recipe without `SIEVERT` needs no radiation.
- **Bee specialties:** `jubilance` in `forestry-bees` `extra`. 9 of the 488 species have `JubilanceMegaApiary`; 17 state
  no rule.
- **Keys:** `extra` is part of a recipe's identity, so those 22 and 104 recipes got new keys in each release. G7 failed
  only for `gt:bw.recipe.BacteriaVat` and `gt:bw.recipe.radhatch`, acknowledged per build. On 2.9.3 the recipes are
  identical to the previous build apart from radiation.
- **Published:** game runs in export run 51111142104, published by the gate-only run 51119108915. 2.9.3 is `186eb64d`.
- **Fixed on the way:** a gate-only run did not fetch the rejected build's `images.sqlite` and stopped before the gates.

## M8: remaining registry domains (complete for 2.9.x, 2026-12-21)

Published for 2.9.0–2.9.3 by run 50951381051 (commit 2ebcea2), and the index was updated. The other 16 releases were
rejected: 2.7.0–2.8.4 keep their earlier builds, and 2.4.0–2.6.1 still have none.

| Release | Build | Recipes | Items |
|---|---|---|---|
| 2.9.0 | `57e59360f6f0` | 325,948 | 60,341 |
| 2.9.1 | `6c66ed501f1e` | 327,165 | 60,715 |
| 2.9.2 | `6182081939f4` | 327,038 | 60,682 |
| 2.9.3 | `a2c504cd2f85` | 326,281 | 60,690 |

| Rejected | From M8 (G1) | Known from M7 |
|---|---|---|
| 2.4.0–2.6.1 | `gregtech-veins` and `gregtech-overclocks` absent | G1 structures, G5 naquadah reactor map |
| 2.7.0–2.8.4 | `gregtech-veins` absent | G7 pages |

The Thaumcraft, bee, IC2 crop and mob collectors ran complete on every release. CropsNH is absent before 2.9.0, where
the mod does not exist. Local checks on 2.9.3 before the push:

| Collector (2.9.3) | Records | Time | Left out |
|---|---|---|---|
| `gregtech-veins` | 43 dimensions, 122 veins, 54 small ores, 48 fluid deposits | 8 ms | nothing |
| `thaumcraft` | 628 arcane, 778 crucible, 768 infusion, 23,666 essentia | 0.7 s | wand and jar recipe classes, one recipe whose output is no item |
| `forestry-bees` | 488 species | 7 ms | nothing |
| `ic2-crops` | 29 crops | 2 ms | drops (random, computed in code) |
| `cropsnh-crops` | 181 crops | 24 ms | nothing |
| `kubatech-mobs` | 363 mobs with 5,094 drops | 47 ms | nothing |
| `gregtech-overclocks` | 25,240 distinct inputs, 118 maps | 0.7 s | nothing |

- **Checked against NEI:** the live 2.9.3 build has the same 628 arcane and 778 crucible recipes on its NEI pages. The
  registry has more infusions (763 distinct against 723; NEI has no page for infusion enchanting), crops (181 against
  179), bees (488 against 454) and mobs (363 against 332).
- **Full build** from the new server export and a saved 2.9.3 client capture: 326,282 recipes, 60,691 items, 143 MB
  (128 MB without M8). G3, G4, G5, G7 and G8 pass against the same capture without M8, and no existing recipe key is
  lost. G1 and G2 could not pass there, because the saved capture has no icon images or static files.
- **gtnh-planner** (read in the alu repository, 2026-12-21): it computes overclocks itself, so it uses base EU/t, ticks
  and special values, not `recipe_overclocks`. Its bee and crop maths need the princess, lifespan, seed, growth cycle
  and growth multiplier, which the collectors export. alu's adapter turns only GregTech recipes into planner recipes so
  far; mapping `forestry:bees` and `cropsnh:crops` is alu's part of M10.
- **Packdata** is byte-identical with and without M8, apart from `meta.json`.
- **G4** no longer counts the new families when the previous release was exported without them. Otherwise 2.9.0 would
  show about +23% recipes against 2.8.4 and fail.
- **Six blast furnace recipes** have no overclock rows: no coil reaches their heat at a voltage that can run them.
- **Dropped:** publishing 2.4.0–2.8.4 with M8 data (the owner's decision, 2026-12-21). It would need readers for two older
  ore-plugin layouts, the older overclock calculators and the M7 fixes. 2.7.0–2.8.4 keep their earlier builds, and
  2.4.0–2.6.1 have none.
- **Known gap in rejected builds only:** the 2.7.0 calculator has `setSpeedBoost` where the collector calls
  `setDurationModifier` (read in the source, not run), so its pyrolyse entries would be skipped while the collector
  reports complete.
- **Open:** the Thaumcraft, bee, crop and mob NEI pages are stored next to the registry families. Dropping them needs
  the owner's decision, because G3 counts them as missing categories.
- **Effect of the M7 limitations:** exporter changes relaunch every release. Until G7 accepts 2.7.0–2.8.4 again, M8's
  data can reach published builds of 2.9.0–2.9.3 only.

## M7: backfill and dailies (2026-12-21)

DESIGN §18 asks for all 20 stables `active` and green. They are all `active`, and 14 have a live build.

**Export run 50927455718 (commit 65baaa3, all 20 releases, game relaunched)**

| Releases | Result | Live build |
|---|---|---|
| 2.9.0–2.9.3 | published | from this run |
| 2.7.0–2.7.4, 2.8.0–2.8.4 | rejected by G7 only | an earlier build, unchanged |
| 2.4.0–2.6.1 | rejected by G1 and G5 | none |

**Known limitations**

- **2.4.0–2.6.1 have no published data.** The client now reaches NEI and every other collector completes
  (56,501–57,209 items, 324,413–328,571 recipes), but two things reject the build:
  - G1: `client/structures` is `partial`. BlockRenderer6343 1.0.3 (2.4.0) adds every controller to its static list
    again each time NEI creates the page: 214 distinct controllers with structures behind a list of 4,095,658, so
    the collector reaches its 1200 s limit. The lists of 2.4.1, 2.5.0, 2.6.0 and 2.6.1 are millions long too; the
    cause there is (inferred).
  - G5: `gt.recipe.fluidfuelnaquadahreactor` holds one recipe without inputs or outputs, which NEI does not draw.
- **2.7.0–2.8.4 cannot be refreshed.** Any change that relaunches their game or rebuilds them is likely to be
  rejected by G7, because these pages differ between two exports of the same pack. Their live builds stay valid:

  | Page | What varies | Failed on |
  |---|---|---|
  | `gg.recipe.componentassemblyline` | input order, about 130 of 141 recipes | 2.7.0–2.7.4 |
  | `gt.recipe.multimixer` | input order, 6–9 recipes | 2.7.1, 2.7.2, 2.7.4, 2.8.2, 2.8.3 |
  | `gt.recipe.multielectro` | output order, 2–3 of about 350 recipes | 2.7.1, 2.7.3, 2.8.1, 2.8.4 |
  | Blood Magic alchemy | one of the usable blood orbs | 2.7.0–2.7.4 |
  | BartWorks ores (`OreNEIHandler`) | which ore is drawn as the result | 2.7.0–2.8.4 |
  | Fireworks | random examples | 2.7.0–2.8.4 |

- **Keys on those pages are not stable identities.** A consumer should not persist them across builds.
- **G4 will reject two releases if the older ones are ever published.** 2.5.0 lacks 6 of 2.4.1's categories and
  2.7.0 lacks 19 of 2.6.1's, against a limit of 5. Most of their recipes moved to other maps or pages; the six IC2
  machine pages (61 recipes) are mostly gone in 2.7.0.
- **A rejected build's raw input is pruned** by the index job, so another attempt relaunches the game.

**Drafted, not applied**

Fixes for the G1, G5 and G7 causes were written and tested locally, and the owner chose not to apply them. Rebuilt
with them, two captures of each of 2.7.0–2.8.4 agree within G7's limit, and 2.4.0–2.6.1 pass G5; the structures fix
has only been compiled. Applying them also needs G4 acknowledgements for 2.5.0 and 2.7.0 and one-time G7
acknowledgements for the 14 published releases.

## M6: static readers and the packdata bridge (2026-12-21)

**Landed**

- `packages/static` reads three things straight from the client zip:
  - the quest book, from either the 2.9.3 single `DefaultQuests.json.gz` or the older per-quest directory;
  - the GuideNH pages;
  - the block textures, using the vanilla client jar named by the pack's patch.
- The M6 tables are in `data.sqlite`, and `block_textures` is filled in `images.sqlite`.
- The static stage runs in `export`: CI plans `static+build` when the static key is new, and stores the static raw
  input under its own key.
- `packages/packdata` and `almanac emit packdata <release>` write alu's `brain/packdata/*` from a build, with a
  strict contract per file. Without `--from`, the command pulls the release into `$ALMANAC_CACHE/pulled/<build>/`.

**Measurements**

- **Our port against alu's own Python on 2.9.3:**
  - 3,798 quests identical field for field, in the same order;
  - 46 chapters;
  - 721 guide pages;
  - 6,377 atlas cells pixel-identical.

  alu's own reader cannot read 2.9.3's single-file quest book.
- **CI run 50737769582:** static stage plus build from the stored game raw input.
  - The stage read 3,798 quests in 0.7 s, 721 guide pages in 0.4 s and 24,631 textures in 14.1 s.
  - Every gate passed; G7 lost 0 keys and added 0.
  - Published build `c6decaab`.
- **Emit from the published build:**
  - 34.6 s including the pull; 173 MB of output;
  - `recipes.jsonl` is 120 MB with `any` uncapped.
- **alu's checks, in a scratch copy of the brain at alu `2c6ad4c` under Node 24.22.2:**
  - the two real-packdata tests (`planner-adapter`, `production`) pass;
  - `loadPackData` reads every file with no warnings in 1.5 s.
- **Counts against alu's 2.9.0 export:**

  | | 2.9.3 | alu 2.9.0 |
  |---|---|---|
  | items | 45,369 | 63,678 |
  | recipes | 299,544 on 365 pages | ~296k |
  | machines / structure lines | 334 / 1,483 | 334 / 1,426 |
  | Chisel groups | 330 | 297 |
  | tooltips | 36,611 | 54,732 |
  | quests / chapters | 3,798 / 46 | 3,814 / 46 |
  | guide pages | 721 | 689 |
  | texture cells | 6,100 | 5,487 |

**Open (data the brain uses that a build lacks; DESIGN §16)**

- Names for the 15,311 items NEI does not list. They are left out of `items.jsonl`, which is why it is shorter than
  alu's.
- NEI page titles: handlers fall back to keys.
- GT recipe categories within a map: nine NEI pages merge into their map.
- Catalysts of the crafting and furnace pages.
- The NEI list position of NBT stacks.
- alu runs `live:testserver` on its isolated test instance when one is up.

## M5: client export (2026-12-21)

**Landed**

- `packages/harness`:
  - a Prism launcher: instance resolution, runtime downloads verified by sha1 into a shared cache, an offline account
    with Java's name-based UUID, `options.txt`;
  - Xvfb with llvmpipe;
  - shared supervision for both sides;
  - the server stays up until the client is done.
  - Q13: our own launcher, not upstream's prism-bootstrap.
- `exporter/`:
  - the client driver: join, NEI readiness, then the collectors;
  - nei-items, names, nei-pages (NEI's recipe id), nei-recipes (uncapped permutations, fluid displays resolved, GT
    outputs once with their chances), structures (with the placed item), blocks, tooltips, icons and fluid-icons;
  - server-side chisel.
- `packages/build`:
  - the tooltips, structures, carving and blocks tables;
  - `images.sqlite`, with its own content hash;
  - coverage counts;
  - the G5 cross-check.
- `packages/gates`: G5; G3 coverage; G1 now judges and requires both sides.
- `packages/cli`: images.sqlite through publish, promote and `pull --images`.
- NEI page keys are `nei:<recipe id>/<handler class>` (DESIGN §6.3).

**Measurements**

- Local, Ryzen 7 5800X with llvmpipe:

  | | |
  |---|---|
  | client: launch to NEI ready | 120–130 s |
  | client collectors | 306–342 s |
  | client peak RSS | 9.4–9.9 GiB |
  | server peak RSS | 3.2 GiB |

- CI, ubuntu-24.04, run 50724754334:

  | | |
  |---|---|
  | server ready | 94 s |
  | client: launch to NEI ready | 220 s |
  | client collectors | 524 s |
  | client peak RSS | 9.78 GiB |
  | server peak RSS | 3.40 GiB |

  That fits 16 GB (Q2).
- Output:

  | | 2.9.3 |
  |---|---|
  | items | 60,680 (40,479 in NEI, all with English names) |
  | recipes | 299,703 in 323 categories (155 NEI pages) |
  | NEI recipe records | 296,488 |
  | tooltip records | 46,870 |
  | structures | 1,477, for all 334 controllers |
  | Chisel groups | 330 |
  | blocks | 5,273 |
  | `data.sqlite` | 129 MB |
  | `images.sqlite` | 90 MB |

- Icons (Q3): 56,008 of 56,037 item stacks drawn at 32 px (49,798 distinct PNGs; 19 blank, 6 magenta, 4
  checkerboard), plus 1,469 of 1,474 fluids.
- G5: 151,406 of 183,890 server comparison keys (82.3%) are drawn by NEI; 60 GT maps match exactly.

**Decisions and findings**

- **Q5:** NEI 2.8.178's handler id defaults to the class name, so the pages record NEI's own recipe id. That id is
  shared by every page of a kind, so keys add the handler class.
- **G5 is hard only when a map's NEI page draws nothing.** GT shows the cutting saw only through
  `gt.recipe.fakecuttingsaw`.
- **The first full build changed 33,857 GT and crafting keys against the server-only baseline**, through the
  NEI-listed NBT identity rule (DESIGN §6.1). The same server raw gives the old keys only without the client side.
  The owner approved a reviewed promotion: 17 G7 acknowledgements for build `1c85ebb2`. G1 now requires the client
  side, so a run without it fails instead of silently reverting these keys.

**Open**

- **G5 differences on 108 maps are notes,** not yet studied. The likely causes: NEI permutation lists against ore
  members, NEI-only display recipes, and EU/t differences.
- **BlockRenderer6343 also previews non-GT StructureLib multiblocks.** Those are not exported yet.

## M4: store, publish, gates, automatic reruns (2026-12-21)

**Landed**

- `packages/store`:
  - backends `file:`, `r2:` and `cffs:`; the last two are one S3 client signed with aws4fetch;
  - multipart uploads above the part size, which is 16 MiB for cffs;
  - `verify()` (HeadBucket);
  - the layout, pointer and index documents, directory transfer, and prune.
- `packages/gates`: G1–G4, G7 and G8, with `thresholds.json` and the `catalog/acknowledged.json` acknowledgements.
  - G1 also reads each side's run status, which the build report now carries.
- `packages/cli`:
  - run keys (DESIGN §10) and `plan`;
  - `export`: the planned stages, the gates, then publish or reject. A no-op publish happens when the content hash is
    unchanged;
  - `mirror`, `index` (changes.sqlite, index.json, failure issues, prune), `promote` (rollback and reviewed
    promotion) and `pull`.
- Workflows: `export.yml` (plan → exporter when needed → the matrix over `export-release.yml` → index) and
  `discover.yml`.
- The store is the owner's cloudflare-fs, with the reasons in DESIGN §9.2. cloudflare-fs gained multi-key S3 auth
  scoped per bucket (its branch `s3-multi-key`, deployed), and gtnh-almanac has its own key.

**Measurements**

- Live store (`cffs://gtnh-almanac`), measured from the dev box:

  | | |
  |---|---|
  | HeadBucket | 1.5 s |
  | small put or get | ~0.3 s |
  | 40 MiB multipart upload | 14.6 s |
  | 40 MiB download | 6.3 s |
  | mirroring 2.9.3's two packs (1.33 GB, the client downloaded from upstream) | 604 s |
  | `almanac pull 2.9.3` (data.sqlite.zst, 23.6 MB) | 7.8 s |

- First publish, run 50708789108:
  - the pack came from the store mirror;
  - `ready` after 92 s, collectors 4 s, peak RSS 3.07 GiB, the release job 6 min 22 s;
  - G1, G2 and G8 passed; G3, G4 and G7 were skipped for lack of a baseline.
- Rebuild only, run 50709863948:
  - plan, release and index took 1 min 46 s in all;
  - G3 passed; G7 passed with 0 of 250,259 keys lost;
  - the content was unchanged, so the pointer moved to the new build key and reused the stored files.
- The pulled database opens under Node 24.22.2's `node:sqlite` (`compat.mjs`).
- 219 tests, including the pipeline integration test on a `file:` store: publish, G3 rejection, failure issue
  through a stubbed `gh`, pull, promote and rollback.

**Open**

- **Consumer access.** alu needs no read-only key: its deploy pulls and emits on the owner's machine (DESIGN §16). A
  read-only flag on cloudflare-fs keys remains the long-term addition for other consumers.
- **From the gates review:**
  - M5's builder must drop `NotEnoughItems:neiFluidDisplay` entries from the NEI item list, or G2 must check `items`
    as well as slots.
  - G3's coverage checks need counts the report does not have yet (items with an en_US name, icons, tooltips).
  - `almanac gate --all` on a retired release with an older schema would fail its `user_version` checks; it should
    judge against the schema that build recorded.
  - The "keys gained and lost against P" summary is not built yet.
- **From the cloudflare-fs agent, to fix in that repo:**
  - aborting a multipart upload can delete a deduplicated staged chunk that another pending write references;
  - HeadBucket accepts a top-level file;
  - `pnpm run deploy` from its root fails; deploy from `crates/cffs-edge/` works.
- `discover.yml` has not run yet. Its first scheduled or dispatched run commits catalog changes with
  `GITHUB_TOKEN`.


**Landed**

- `packages/harness`:
  - resumable, sha256-checked fetch, with a URL → sha256 record until `mirror` exists;
  - yauzl unpack;
  - Temurin lookup in env, then setup-java, then a download from Adoptium;
  - `shape/`: `server.properties`, JVM flags, disabled mods;
  - server launch from the pack's own `startserver-java9.sh`;
  - supervision: phase limits, fail-fast patterns, process-group kill, one restart, peak RSS.
- `almanac fetch` and `almanac export`. In M3, `export` runs fetch → server → build into `.almanac/runs/<release>` and
  fails on an incomplete collector or an unsound build.
- `exporter/`: the Forge mod with lifecycle, sink, typed NBT and reflection, plus the six M3 server collectors. GT goes
  through the rework-era adapter compiled against GT 5.09.54.279. 47 JUnit tests.
- `export.yml` (dispatch only) and the `exporter` CI job.

**Measurements (local, 2.9.3)** are recorded in DESIGN §11.6 and Q15:

| | |
|---|---|
| boot to `ready` | 34–60 s |
| server collectors | 2 s |
| peak RSS | 2.95–3.58 GiB |
| whole run | about 220 s |
| recipes | 250,262 in 168 categories |
| items | 54,197 |

All six collectors are `complete`, and the build has no invalid rows, collisions or integrity problems.

**Found on real data, and handled**

- **GT's `isDeprecated()` builds client-only tooltips on a server.** Deprecation is now read from class bytes.
- **2.9.3 registers an empty ore name.** Raw input carries it; the builder leaves it out with a note.
- **2,644 GT recipes carry a data object in `mSpecialItems`.** They are kept, with `extra.special_class`.
- **5 GT inputs are `ItemDoor`s with no registry name.** Those slots are written as `null`, with a note.
- **GT metadata is recipe identity.** All of it goes into `extra` under GT's spellings: cleanroom, coil_heat, and
  about 60 more.

**Open**

- Repeat exports of 2.9.3 are not byte-identical. Two causes, both handled:
  - 113 GT recipes came back with their outputs in another order. Their maps are listed in
    `data/unordered-outputs.json`, and their outputs are sorted.
  - Two GT++ fluid colours depend on startup order (DESIGN Q17). M4's no-op publish and G7 compare per-table
    hashes and accept a `fluids`-only difference.
- Item meta follows the alu body's rule `isItemStackDamageable() ? 0 : getItemDamage()`, so keys join with the bot's
  inventory (DESIGN §6.1).
- Crafting skips special recipe classes, counted in the collector notes: 2,304 dynamic NBT recipes, 155 AE2 and 66
  Blood Magic recipes, and a long tail. M5's G5 cross-check against NEI measures the gap.
- `cropsnh_crop` metadata objects are skipped; M8 covers crops.

## M2: schema, identity, builder on fixtures (2026-12-20)

**Landed**

- `packages/schema`: the §5.2 DDL (plus `changes.sqlite`), canonical JSON and typed NBT, the identity functions
  (item, stack, choice, NEI category, recipe content key, family key), and the zod raw schemas for the ten M2
  collectors. That code is the exporter's contract. The release-id code moved here from `catalog`, so `buildKey`
  covers it.
- `packages/build`:
  - the §4 source table;
  - the raw reader (`.jsonl.gz`, or plain `.jsonl` for fixtures);
  - the normalizer: ore and choice resolution, NBT identity, slot order, dedupe into `copies`, EU/t clamp;
  - the SQLite writer and the canonical dump and content hash;
  - `keys.jsonl.zst`, the change computation and `changes.sqlite`.
- `almanac build <raw> --out DIR` and `almanac dump <db> [--table]`.
- A hand-written raw fixture covering both sides and every M2 collector.
- The `compat` CI job: the database is built on Node 26 and opened with Node 24.22.2's `node:sqlite` by a script with no
  dependencies.

**Measurements**

- 76 tests. G6 passes: two builds of the fixture are byte-identical, and three shuffled inputs give the same content hash.
- Size, on synthetic GT-only raw input:

  | Recipes | Slots | Items | `data.sqlite` | As zstd | Time | Peak RSS |
  |---|---|---|---|---|---|---|
  | 10k | 43k | 33k | 6.6 MB | 1.5 MB | 1.1 s | 210 MB |
  | 100k | 434k | 95k | 35.6 MB | 11.6 MB | 8.0 s | 748 MB |

  This is recorded in DESIGN §8.
- `compat`: Node 24.22.2 (SQLite 3.53.4) opens what Node 26.15.1 (SQLite 3.54.1) wrote.

**Decisions recorded in DESIGN**

- §5.2: `items.block` is nullable, because a server-only export cannot know it.
- §6.2:
  - an exact ore match counts only when one ore has that member set;
  - a wildcard input resolves like an alternative list;
  - a list with one member is that member.
- §6.4:
  - registry slot numbers are array indices, with gaps at empty positions;
  - the stored order is `in`, `out`, `other`;
  - non-grid inputs on NEI grid pages are numbered from 9;
  - merged copies combine their attributes in an order-independent way.
- §7:
  - `run.json` no longer lists mods;
  - the slot form is `{i, chance?, consumed?, grid?}`;
  - zero-size GT stacks stay `n: 0` in raw input;
  - NEI pages and recipes join through an explicit `index`.

**Open for later milestones**

- `natural` keys (M8) and the G5 comparison key (M5) are not written yet. Each lands with the milestone that first uses
  it.
- `nbt-identity.json` is empty; M5 seeds it from the build report's `nbtCandidates`.
- `category-aliases.json` is empty; M7 fills it.
- G2 thresholds: the build reports invalid rows and collisions, and M4's gates judge them.

## M1: scaffold and catalog (2026-12-20)

**Landed**

- Workspace on Node 26.15.1 (`.tool-versions`) and pnpm 12.30.1, with TypeScript 7.1.2 (native `tsc`), Biome 2.6.11,
  Vitest 5.1.2, tsdown 0.23.11, zod 4.6.7 and commander 15.1.0.
- `packages/catalog`: the versions.json schema, id normalization, version order, the channel and JDK rules, the status
  policy, and the merge that keeps recorded hashes, sizes and pins.
- `packages/cli`: `almanac discover [--from <file>]` and `almanac catalog [--status <list>]`.
- `catalog/overrides.json` and the generated `catalog/releases.json`; `ci.yml` with the `check` job.

**Measurements**

- Live `discover` on 2026-12-20: 44 entries, with 1 `active` (2.9.3), 19 `pending`, 23 `on-demand` and 1 `excluded`
  (`april-fools-2025`). That matches the DESIGN §18 prediction. A second run left the file byte-identical
  (sha256 `1558bc78…`).
- `pnpm test`: 40 tests in about 0.5 s. A catalog and CLI build takes about 0.2 s.

**Decisions recorded in DESIGN §15.1**

- A label that is not a version gets a slug id and is `excluded`. That makes April Fools `april-fools-2025`, where
  DESIGN previously said `aprils-fool-2025`.
- Every catalog entry has every key, with `null` for unknown values.
- A rediscover keeps the recorded `size`, `sha256`, `manifest` and `translations` across URL changes, and reports the
  change so that `mirror` can verify the new file.

**Tooling notes**

- Biome skips three kinds of file:
  - `catalog/releases.json`, because it is generated and its bytes are the contract;
  - `pnpm-workspace.yaml`, because pnpm rewrites it with its own quoting;
  - `*.md`, because Biome 2.6 formats Markdown and the docs keep their own layout.
- pnpm 12 asks before a package installs agent skills. tsdown's request is denied in the `permissions` block of
  `pnpm-workspace.yaml`.
- Packages export a `source` condition, and `tsconfig.base.json` sets `customConditions: ["source"]`, so typechecking
  reads other packages' sources without building them first.
- `pnpm almanac` sends the build output to stderr, so the CLI owns stdout. M4's `plan --json` depends on that.

**Coordination with alu (2026-12-20).** The alu session's answers are now in DESIGN §2, §16 and §18 M6:

- The porting reference is `03f22a4`.
- `emit packdata --name-lang` defaults to en_US.
- M6 is accepted by alu's two tests that read real packdata, plus a load check and a conformance check, rather than
  by alu's whole suite.
- alu would like M6 pulled forward once M5 lands, because the live brain on 2.9.3 has no game data yet.

**Open**

- The Claude Code sandbox, which this project turns on, makes `.git/config` read-only. It also mounts placeholder
  dotfiles into the working tree; `.git/info/exclude` hides them locally. Anything that writes git config, such as
  `git remote add`, runs outside the sandbox.
- `pnpm install` also runs outside the sandbox, because the pnpm store in `~/.local/share/pnpm` is read-only inside it.
- `disableMods` lists Opis and CraftPresence. VisualProspecting stays out until M5 shows it breaks a joined client; the
  oracle removed it only for main-menu runs.

## Next

M4 adds the store, pointers, `plan`, gates G1–G4, G7 and G8, `promote`, the full `export.yml` on push, `discover.yml`
   and `pull`.

