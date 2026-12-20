# alu_gtnh_aiplayer game-data exporter: inventory (read 2026-12-20)

Source repo: `/home/igoforth/.local/src/alu_gtnh_aiplayer` (MIT). Spec of the output: `docs/PACKDATA.en.md`.

## Java exporter (`mod/src/main/java/alu/aiplayer/export/`, 3,109 lines, client-only)

| File | Lines | Purpose |
|---|---|---|
| ExportClient.java | 185 | Tick-driven driver: joins a server from the title screen (`aiplayer.export.join=HOST:PORT`; the game's own `--server` arg "trips over Forge in this version"), waits for NEI (`NEIClientConfig.isLoaded`, `ItemList.loadFinished`, handler count stable ≥600 ticks, ≥1200 ticks in world), runs exports on a daemon thread, writes `export.ok`/`export.failed`, `mc.shutdown()` with a 90 s watchdog. |
| NeiExport.java | 757 | `items.jsonl`, `recipes.jsonl`, `handlers.json`, `blocks.jsonl`, meta `nei`; `names()` = second-language pass. |
| StructureExport.java | 357 | Builds each multiblock in BlockRenderer6343's `TrackedDummyWorld` via StructureLib → `structures.jsonl`. |
| CarvingExport.java | 102 | Chisel groups → `carving.jsonl`. |
| ItemRows.java | 110 | Representative stack per items.jsonl line; `itemsSha1`. |
| TooltipExport.java | 714 | `tooltips.jsonl` (plain/Shift/Ctrl), reads ChromaticTooltips by reflection, NEI fallback. |
| Hover.java | 241 | Fakes "inventory open, mouse on slot, keys held" (lwjgl3ify or LWJGL2 key state). |
| IconExport.java | 438 | Icon sheets via FBO; each item drawn on black and on white to recover alpha. 32 px cells, 2048² sheets. |
| TooltipShots.java | 205 | QA screenshots only. |

System properties: `aiplayer.export=<dir>`, `aiplayer.export.join`, `aiplayer.export.only=names|tooltips|icons|shots`, `aiplayer.export.tooltips.probe`, plus `fml.readTimeout=180`.

Needs a world + player: NEI item list and handlers, tooltips (`GuiInventory(thePlayer)`, `addInformation(..., thePlayer, ...)`), TooltipShots. Structures use a dummy world but find their handler among NEI's handlers on the client thread. Icons need GL. Registry-only (no world): blocks, carving, names.

Why a dedicated server rather than singleplayer: **not documented**. Likely reasons (inferred): same jar as the server-side bot mod (singleplayer would start its server components), and a test server already existed. A standalone exporter could probably use singleplayer (untested).

Coupling: export/ uses only `AiPlayerMod.LOG`; loaded reflectively from `AiPlayerMod.init` when `-Daiplayer.export` is set. Only compile dependency needed: `com.github.GTNewHorizons:NotEnoughItems:2.8.171-GTNH:dev`; everything else by reflection (GT `GTNEIDefaultHandler.getCache()` → `mRecipe` fields, StructureLib, Chisel `CarvingUtils`, ChromaticTooltips, GuideNH, lwjgl3ify). Gradle: GTNH convention plugin (settings 2.0.33, blowdryer 0.2.2), Forge 10.13.4.1614, `enableModernJavaSyntax=jabel`, Gradle 9.7.1, JDK 25 toolchain.

Reads GT recipes through the NEI handler's cache (not `RecipeMap` directly); other pages from what NEI draws (`PositionedStack`), so non-GT pages have no eut/ticks/fluid fields.

## Launch tooling (Python)

- `tools/client` (308 lines): unpacks the Prism/MultiMC zip `instance/`, reads `patches/<uid>.json` in order (`net.minecraft`, `org.lwjgl3`, `me.eigenraven.lwjgl3ify.forgepatches`, `net.minecraftforge`, `me.eigenraven.lwjgl3ify.launchargs`), downloads libraries (libraries.minecraft.net default) and assets (resources.download.minecraft.net; ~1.1 GB total), natives, offline account (UUID = md5("OfflinePlayer:"+name) hex), `-Xmx8G -Xms2G`, `DISPLAY=:10` (needs a GPU on the maintainer box), options.txt (`lang`, renderDistance 2, maxFps 20, sound 0).
- `tools/export-packdata` (303 lines): start 1 `--lang zh_CN` full export joined to `127.0.0.1:10186` (30 min limit, 1 retry); start 2 `--lang en_US` names only, no join (15 min); merges English names into items/blocks as `en`; reruns tooltips/icons if `itemsSha1` mismatch (40 min).
- `tools/make-packdata.py` (1,054 lines, stdlib, reads the client zip without unpacking): `quests` (BetterQuesting DefaultQuests JSON + `config/txloader/forceload/betterquesting/lang/<lang>.lang`; ids by `short_id`), `textures` (block textures from every mod jar + vanilla jar → atlas), `guide` (GuideNH `config/guidenh/*.zip`, `assets/<book>/guidenh/_<lang>/<path>.md`).

## Output (brain/packdata), from the 2.9.0 client export

| File | Schema | Size |
|---|---|---|
| items.jsonl | `{id, meta, name, en?, ores?[], variants?}` | 63,678 lines |
| blocks.jsonl | `{id, meta, name, en?, color[r,g,b], top?, tex, texTop?, falls?, light?}` | — |
| handlers.json | `[{key, name, mod?, class, machines?[{id,meta}], grid?, recipes, read, ms}]` | — |
| recipes.jsonl | `{h, in[], out[], other?, fin?, fout?, eut?, ticks?, special?, fake?}`; slot forms `{id,meta,n,name?,g?,chance?}` or `{n,ore?,any[[id,meta]≤12],more?}` | ~296k recipes, ~100 MB |
| structures.jsonl | `{id, meta, name, tiers[], maxTier, size, controller, facing, blocks[], palette[], runs[], info?, structureInfo?}` | 334 machines |
| carving.jsonl | `{group, ore?, variants[{id,meta,name}]}` | 297 groups |
| tooltips.jsonl | `{id, meta, tip[], shift?, ctrl?}` | 54,732 lines, 6 MB |
| icons/ | 2048² sheets, 32 px cells, icon n = items.jsonl line n | 16 sheets |
| textures/ | atlas of block textures, 16 px tiles | 5,487 tiles |
| quests.jsonl / questlines.json | quests with prerequisites, tasks, rewards; 46 chapters | 3,814 quests |
| guide.jsonl | GuideNH pages, one row per (book, lang, path) | 689 pages |
| meta.json | one section per producer (counts, timings, formats) | — |

Identity: `id` = registry name with case kept (`gregtech:gt.metaitem.01`), `meta` = damage (32767 kept as wildcard); NBT never part of identity. Fluids on GT pages `{f: Fluid.getName(), name, mb}`; on other pages drawn as items (`NotEnoughItems:neiFluidDisplay`, meta = unstable runtime fluid id).

Known gaps: tooltips 20-min limit and some unreadable/random items; 21 missing + 16 checkerboard icons; structures only default options; non-GT pages lack energy/duration; per-item NEI pages can be cut short (8 min/page); slot alternatives capped at 12; items.jsonl line order changes slightly between exports; export only ever done on Linux with a GPU.
