# gtnh-almanac

gtnh-almanac exports the static game data of every GT New Horizons release (Minecraft 1.7.10 modpack) and publishes
it as SQLite files, one set per release. The data covers:
- items and names;
- every recipe, with exact GregTech numbers;
- the ore dictionary and fluids;
- multiblock structures, tooltips and icons;
- the quest book and the in-game guide.

It merges two MIT exporters:
- **gtnh-factory-flow's `gtnh-calc-oracle`** reads registries on a dedicated server;
- **alu_gtnh_aiplayer's exporter** reads NEI and renders, in a client joined to that server.

Everything runs in GitHub Actions on hosted runners, through the same CLI you run locally. A change to the exporter,
the normalizer or the schema rebuilds every supported release, and the game relaunches only when its output can
change. The first consumer is the alu AI-player brain (Node 24, `node:sqlite`).

The normative design is [docs/DESIGN.md](docs/DESIGN.md). Before changing an area, read its section there. Progress
per milestone is in [docs/STATUS.md](docs/STATUS.md).

## Stack and layout

| Path | Contents |
|---|---|
| `exporter/` | The Forge 1.7.10 mod: Java, the GTNH mod template (Gradle, JDK 25 toolchain, Jabel to Java 8 bytecode). **Server collectors:** registries. **Client collectors:** NEI, names, tooltips, icons, structures. It writes raw JSONL.gz. |
| `packages/catalog` | Release discovery from `versions.json`; version ids, ordering, JDK choice, support status. |
| `packages/harness` | Fetches packs (sha256-verified, resumable) and unpacks them; prepares the Mojang runtime; launches and supervises the server and the client under Xvfb. `src/shape/` holds everything that decides what the game sees. |
| `packages/static` | Readers for the pack's own files: quest book, GuideNH, lang files, GTNH-Translations, block textures. |
| `packages/schema` | SQLite DDL, zod schemas for raw records, and identity functions: every key in the dataset, plus NBT canonicalization. |
| `packages/build` | Turns raw input into rows. Applies the source-of-truth table, resolves names per language, dedupes, writes SQLite, computes the content hash, the key file and `changes.sqlite`, and emits alu packdata. |
| `packages/gates` | Quality gates, thresholds, and the reviewed acknowledgements. |
| `packages/store` | Object store with `file:` and `r2:` (S3 API) backends, per-release pointers and `index.json`. |
| `packages/cli` | The `almanac` CLI (commander). Every workflow step calls it. |
| `catalog/` | Committed `releases.json`, `overrides.json` and `acknowledged.json`. |
| `.github/workflows/` | `ci`, `discover`, `export`, `export-release` (reusable), `daily` |

TypeScript runs on Node 26 (asdf `.tool-versions`), with a pnpm workspace, zod v4, `node:sqlite`, Vitest, Biome and
tsdown. The runtime JDK is chosen per release from Temurin 17, 21 and 25 (DESIGN §11.2). Rendering uses Xvfb with Mesa
llvmpipe. The store is the owner's cloudflare-fs, reached through its S3 endpoint (DESIGN §9.2).

## Commands

```bash
pnpm install
pnpm almanac discover                    # refresh catalog/releases.json from gtnewhorizons.com/versions.json
pnpm almanac plan                        # per release: what needs a game run, a static read, or only a rebuild
pnpm almanac fetch 2.9.3                 # download, verify sha256, unpack server + client packs into .almanac/work
pnpm almanac export 2.9.3                # full run: fetch, game (server+client), static, build, gate, publish
pnpm almanac export 2.9.3 --stage build  # rebuild from stored raw input; no game launch
pnpm almanac gate 2.9.3                  # re-run the gates of the latest build against its baselines
pnpm almanac promote 2.9.3 <buildKey>    # point a release at a stored build (rollback or reviewed promotion)
pnpm almanac release                     # put the published databases on GitHub Releases (--dry-run prints the notes)
pnpm almanac pull 2.9.3 --out ./gtnh-2.9.3.sqlite   # consumer download: verified, decompressed atomically
pnpm almanac emit packdata 2.9.3 --out DIR          # alu brain's packdata files, generated from the database
pnpm almanac build <raw> --out DIR       # one raw export dir -> data.sqlite, keys.jsonl.zst, report.json
pnpm almanac dump <db> --table recipes   # canonical JSONL view of a table, for reading and diffing

pnpm check                               # biome lint + format check (check:fix writes)
pnpm typecheck                           # tsc --noEmit across packages
pnpm test                                # vitest, synthetic fixtures only
pnpm test:e2e                            # real pack + game run, opt-in; needs Xvfb or a display
(cd exporter && ./gradlew build)         # exporter jar -> exporter/build/libs/
```

The store comes from `ALMANAC_STORE`: `file://<dir>` locally (default `.almanac/store`), `cffs://gtnh-almanac` in CI
(`r2://<bucket>` also works). Store credentials live in `.env`, and `.env.example` lists every variable.

## Architecture

Each release flows through these stages (DESIGN §3):
`catalog → fetch → game (server, then client joins it) → static → build → gate → publish → index`.

- **Game.** One job boots the dedicated server with the exporter jar.
  - The server collectors read registries: GT recipe maps, crafting, smelting, the ore dictionary, fluids and Chisel.
    Later milestones add Thaumcraft, bees, crops, mobs and veins.
  - Then one client joins, and the client collectors read the NEI item list and pages, en_US names with their
    unlocalized keys, tooltips, structures and icons.
- **Source of truth.** Each data domain has exactly one source (DESIGN §4). Where both sides see the same data, the
  other side's rows feed only the cross-check gate.
- **Languages.** English is captured in game. Other languages resolve statically from unlocalized keys, through
  GTNH-Translations and the mods' lang files (DESIGN §12.5).
- **Identity.** Keys are pure functions of content or of natural game names (DESIGN §6). They stay stable across
  re-exports without a carry-over ledger. When a recipe really changes, `changes.sqlite` links its old key to its new
  one.
- **Run keys.** The game, static and build stages each have a key hashed from the pack sha256s and the git tree hashes
  of the code that shapes that stage (DESIGN §10). A stage reruns only when its key is new, so a normalizer or schema
  change rebuilds every release from stored raw input without launching the game.
- **Outputs.** Each release gets three zstd-compressed files in the private store and on GitHub Releases:
  - `data.sqlite`: the text data;
  - `images.sqlite`: icons and textures as PNG blobs;
  - `changes.sqlite`: changes against the previous release.

  Each release has a pointer to its current build. The pointer moves only after the gates pass, and it keeps the
  previous builds for rollback (DESIGN §8, §9, §14).

## Hard constraints

- **Game-derived bytes stay in the store, `.almanac/` and this repository's GitHub Releases.**
  - GitHub Releases carry the published databases only (`data`, `images`, `changes`), put there by `almanac release`.
  - Pack zips, raw exports and game logs stay private.
  - The git tree, workflow artifacts and public logs carry only code, synthetic fixtures and counts.
  - The Actions cache holds Gradle caches and Mojang's public 1.7.10 libraries and assets, and nothing else derived
    from the game.
- **Every published database is a pure function of its catalog entry and one commit.**
  - Data files hold inputs and content only. Build times and hosts live in the pointer.
  - To correct data, fix the code and rebuild. The pipeline is the store's only writer.
- **The exporter emits facts with names; `packages/schema` alone derives keys.** Fix identity bugs there, with a golden
  test.
- **Output uses names, never runtime ids.**
  - Use registry names, fluid names and ore names throughout.
  - The exporter translates runtime numeric ids (fluid display metas, item ids) to names inside the JVM.
- **Join rows by identity keys.** Integer `id` columns are local join keys inside one database file; consumers persist
  the text keys.
- **Store exact integers:** EU/t, ticks, fluid in L (= mB), and chance in 1/10000.
- **Take each category from its single source** in the DESIGN §4 table. Overlapping data from the other side goes to
  the cross-check gate.
- **Publish by passing the gates and then moving the pointer.**
  - A failing build is written under `rejected/`, and the current build stays live.
  - `almanac promote` is the only other way the pointer moves.
- **Keep workflow YAML thin.** Each step runs `pnpm almanac <command>`, so every CI step reproduces locally.
- **Exports run only on `push` to `main`, `schedule` and `workflow_dispatch`,** with R2 secrets from the `store`
  environment. Pull-request CI uses fixtures only.
- **Java access rules:**
  - Reach other mods by reflection, or through era adapters compiled `compileOnly` against that era's dev jar.
  - Reach vanilla and Forge members by both MCP and SRG names.
  - Ship a jar with no third-party code.
  - When a mod or class is missing, report that collector `absent`.
- **Server and client load the same mod set.** A mod removed for headless runs is removed on both sides, unless a test
  shows the FML handshake accepts the difference.
- **Output stays readable by Node 24's `node:sqlite` (SQLite 3.53.4).** CI opens every fixture-built database under
  Node 24, and SQL uses single-quoted string literals only.
- **Schema changes:**
  - Add tables and columns freely.
  - A breaking change bumps `PRAGMA user_version` and gets a migration note in DESIGN §5.6. Breaking means renaming,
    removing, changing a meaning, or changing an identity rule.

## Conventions

- **TypeScript** follows `~/.local/src/CLAUDE.md`: `packages/*`, `catalog:` versions, `workspace:*`, strict
  `tsconfig.base.json`, Biome with tabs, tsdown builds, Vitest with tests in `tests/**/*.test.ts` and e2e in
  `*.e2e.test.ts`.
  - **One deliberate addition:** `exporter/` follows the GTNH mod template, because the TS conventions don't cover a
    Forge mod.
- **Names:** packages are `@gtnh-almanac/<name>`, the env prefix is `ALMANAC_`, the Java mod id is `gtnhalmanac` and
  the package is `io.github.igoforth.almanac`.
- **Tests** use small synthetic fixtures written by hand, as alu's brain tests do. e2e tests download packs at run
  time.
- **English (`en_US`) is the primary language of every row.** Other languages are extra rows in `names`, `tooltips`
  and the quest and guide text tables, each with its `source` (DESIGN §12.5).
- **Pin third-party Actions** to a full commit SHA with a version comment. This is a public repository that holds
  secrets.
- **Research facts and status values:**
  - Date research facts `(checked 2026-12-20)`; tag unverified ones `(unverified)` and reasoned ones `(inferred)`.
  - Name status values for what they mean: `complete`, `partial`, `failed`, `absent`.
- **PRs and milestones:**
  - Each PR does one thing.
  - A PR that changes exporter or harness behaviour includes the export summary of at least one release from a
    dispatch run.
  - At the end of each milestone, update `docs/STATUS.md` with what landed, the measurements, and what the next
    session starts with.
- **Ported code keeps its MIT notices in `NOTICE`:** alu_gtnh_aiplayer (© 2026 oyaxira) and gtnh-factory-flow (© 2026
  Samiracle64, © 2026 jackwrichards).

## References

| Where | What |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | Normative design: stages, sources, schema, identity, storage decision, CI, gates, support policy, milestones |
| `~/.local/src/alu_gtnh_aiplayer` (fork `igoforth/alu_gtnh_aiplayer` @ `03f22a4`): `mod/src/main/java/alu/aiplayer/export/`, `tools/client`, `tools/export-packdata`, `tools/make-packdata.py`, `docs/PACKDATA.en.md` | Client exporter, launcher and static readers to port; the packdata format the brain reads today |
| `jackwrichards/gtnh-factory-flow` @ `e493e36` (GitHub MCP): `tools/dataset-pipeline/gtnh-calc-oracle/`, `tools/dataset-pipeline/scripts/` | Registry exporter, server and client launch, normalizer, content-hash recipe ids |
| `GTNewHorizons/DreamAssemblerXXL/.github/workflows/modpack-test.yml`, `GTNewHorizons/HeadlessNH` | Upstream's own CI boot of server plus headless client on `ubuntu-24.04` (checked 2026-12-20) |
| `https://www.gtnewhorizons.com/versions.json` | Authoritative list of downloadable packs, 2.4.0–2.9.3, with `maxJavaVersion` (checked 2026-12-20) |
