# gtnh-almanac

gtnh-almanac exports the static game data of [GT New Horizons](https://www.gtnewhorizons.com) releases (the Minecraft
1.7.10 modpack) into SQLite: items, recipes with exact GregTech numbers, the ore dictionary, multiblock structures,
quests and more. It reads them from the running game, a dedicated server with one client joined to it, and from the
pack's own files.

It is an unofficial project, not affiliated with the GT New Horizons team.

## Getting the data

Download a database from [Releases](https://github.com/igoforth/gtnh-almanac/releases). There is one GitHub release per
game version, currently 2.9.0 to 2.9.3, and its files are replaced when the data is rebuilt.

```bash
curl -LO https://github.com/igoforth/gtnh-almanac/releases/download/data-2.9.3/gtnh-2.9.3.sqlite.zst
zstd -d gtnh-2.9.3.sqlite.zst
```

`gtnh-2.9.3.images.sqlite.zst` has the icons, and `gtnh-2.9.3.changes.sqlite.zst` lists what changed since the release
before. The data is for non-commercial use; see [License](#license).

## What is in a database

Each release becomes `data.sqlite` (about 160 MB), `images.sqlite` (icons and block textures as PNG) and, when there is an
earlier release to compare with, `changes.sqlite`. Counts are for 2.9.3:

| Data | Tables | Size |
|---|---|---|
| Items and fluids, with English names and tooltips | `items`, `fluids`, `names`, `tooltips` | 60,691 items (40,487 with names: the ones NEI lists), 1,474 fluids |
| Recipes: GregTech, crafting, smelting and other mods' | `recipes`, `slots`, `categories`, `category_machines` | 326,281 recipes in 331 categories |
| GregTech overclocking, per voltage tier | `recipe_overclocks` (view) | |
| Ore dictionary | `ore_members` | 43,969 entries |
| Multiblock structures | `structures` | 1,483 layouts of 334 multiblocks |
| Quest book | `quests`, `quest_text`, `quest_tasks`, `quest_rewards` | 3,798 quests |
| In-game guide | `guide_pages` | 721 pages |
| Ore veins, small ores, underground fluids, mob drops | `ore_veins`, `small_ores`, `underground_fluids`, `mob_drops` | 122 veins |

[DESIGN §5](docs/DESIGN.md#5-data-model) has the full schema.

## Query it

Any SQLite client works. With Node 24 or later:

```js
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync("gtnh-2.9.3.sqlite", { readOnly: true });

// What does a centrifuge make from purified galena dust?
const rows = db
  .prepare(`
    SELECT r.eut, r.ticks, n.name, o.amount, o.chance
    FROM slot_view i
    JOIN slot_view o ON o.recipe = i.recipe AND o.side = 'out'
    JOIN recipes r ON r.key = i.recipe
    JOIN subjects s ON s.kind = o.kind AND s.key = o.key
    JOIN names n ON n.subject = s.id AND n.lang = 'en_US'
    WHERE i.category = 'gt:gt.recipe.centrifuge' AND i.side = 'in'
      AND i.key = 'gregtech:gt.metaitem.01@4830'
    ORDER BY o.slot`)
  .all();
```

| eut | ticks | name | amount | chance |
|---|---|---|---|---|
| 5 | 952 | Silver Dust | 1 | 1111 |
| 5 | 952 | Galena Dust | 1 | NULL |

- **Units:** `eut` is EU per tick, `ticks` is the duration, fluids are in litres (1 L = 1 mB), and `chance` is out of
  10,000. A `NULL` chance means always. On an input, `chance` is the chance that it is used up, and `consumed = 0` means
  it never is.
- **Keys:** items are `registry_name@meta`, with `#hash` added for a variant with NBT. Save these keys and recipe keys (`recipes.key`), which stay the same between
  builds while the content is unchanged. Integer ids are only valid inside one file.
- **Missing data:** the `collectors` table says whether each part of an export is `complete`, `partial`, `failed` or
  `absent`.

## Run an export yourself

You only need this to change what is exported, or to export another release. An export downloads the server and client packs, starts both, reads the data and builds the database. You need:

- Linux with about 14 GB of free memory, and several GB of free disk (the two packs alone are a 1.3 GB download);
- Node 26 or later and pnpm;
- JDK 25, to build the exporter mod (the Java version that runs the game is downloaded if it isn't installed);
- Xvfb and Mesa: `sudo apt-get install xvfb xauth libgl1-mesa-dri libegl1 libegl-mesa0`.

```bash
pnpm install
(cd exporter && ./gradlew build)                    # build the exporter mod
pnpm almanac export 2.9.3                           # download, run the game, build, check
pnpm almanac index                                  # list the build, so that pull can find it
pnpm almanac pull 2.9.3 --out ./gtnh-2.9.3.sqlite   # copy the finished database out of the local store
```

Without any configuration, results go to `.almanac/store`. `.env.example` lists the settings, such as other
stores; set them as environment variables, because `.env` is not read automatically. Add `--images` to `pull` for the
icons as well.

## How it works

1. A **Forge mod** (`exporter/`) runs in a dedicated server and in one client joined to it. It writes what it reads as raw
   JSON lines.
2. The **builder** (`packages/`) turns that raw data and the pack's own files into SQLite.
3. **Checks** test that each build is complete and consistent, and compare it with earlier ones. A build that fails is set
   aside, and the last good one stays.

GitHub Actions does this for every maintained release when the code changes, and puts the results on GitHub Releases. The game runs again only if its output could
change; otherwise the database is rebuilt from the stored raw data.

## Development

```bash
pnpm check       # lint and formatting
pnpm typecheck
pnpm test        # small made-up fixtures; no game needed
```

[docs/DESIGN.md](docs/DESIGN.md) is the specification, and [docs/STATUS.md](docs/STATUS.md) records what is done and
measured. Keep game files, exports and databases out of commits.

## License

The code is [MIT](LICENSE). It includes code ported from
[alu_gtnh_aiplayer](https://github.com/aruru-project/alu_gtnh_aiplayer) and
[gtnh-factory-flow](https://github.com/jackwrichards/gtnh-factory-flow), also MIT; see [NOTICE](NOTICE). The license does
not cover the game data an export produces: the modpack's data is CC BY-NC-SA 4.0 (non-commercial), and its mods have
their own licenses. Each database carries this notice in its `dataset` table.
