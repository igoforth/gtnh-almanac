# Status

| Milestone | State | Notes |
|---|---|---|
| M1 scaffold and catalog | complete | `ci` green on GitHub (`igoforth/gtnh-almanac`, run 50686216892, 26 s). |
| M2 schema, identity, builder on fixtures | next | DESIGN §18 M2. No game, no store. |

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
- `disableMods` lists Opis and CraftPresence. VisualProspecting stays out until M5 shows it breaks a joined client; the
  oracle removed it only for main-menu runs.

**Next session starts with** M2: the §5.2 DDL and zod raw schemas in `packages/schema`, identity functions with golden
tests, then `packages/build` on hand-written fixtures and the `compat` job on Node 24.
