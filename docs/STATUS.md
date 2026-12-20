# Status

| Milestone | State | Notes |
|---|---|---|
| M1 scaffold and catalog | complete | `ci` green on GitHub (`igoforth/gtnh-almanac`, run 50686216892, 26 s). |
| M2 schema, identity, builder on fixtures | complete | `check` and `compat` green on GitHub (run 50688249567). |
| M3 harness and server export of 2.9.3 | next | DESIGN §18 M3: first game launch. |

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

M3 starts the first game launch:

- `packages/harness`: fetch, unpack, the JDK rule, the server launch from the pack's start script, and supervision;
- `exporter/`: the Gradle template, lifecycle, `JsonlSink` and `NbtJson` writing the §7 forms, `Reflect`, and the M3
  server collectors;
- `export.yml`, dispatch only.

The raw schemas in `packages/schema/src/raw/` are the contract the Java side writes to.

