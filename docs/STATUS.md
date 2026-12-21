# Status

| Milestone | State | Notes |
|---|---|---|
| M1 scaffold and catalog | complete | `ci` green on GitHub (`igoforth/gtnh-almanac`, run 50686216892, 26 s). |
| M2 schema, identity, builder on fixtures | complete | `check` and `compat` green on GitHub (run 50688249567). |
| M3 harness and server export of 2.9.3 | complete | `export.yml` run 50697890970 on ubuntu-24.04: every M3 collector `complete`, the build sound; boot 96 s, 3.14 GiB peak RSS, 5 min 11 s job. |
| M4 store, publish, gates, automatic reruns | next | DESIGN §18 M4. |

## M3: harness and server export of 2.9.3 (2026-12-20)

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

