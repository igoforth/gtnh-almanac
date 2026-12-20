# gtnh-factory-flow dataset pipeline (oracle): research notes

- **Repo:** `jackwrichards/gtnh-factory-flow`
- **Commit:** `e493e36a64d5a226e6110fab8a765ae08c3bf7c5` (2026-10-26). This is also the current `main` HEAD, so main does not differ.
- **Last commit that touched `tools/dataset-pipeline/`:** `ca2d742` (2026-10-25, inputChance).
- **Paths:** relative to `tools/dataset-pipeline/` unless they start with `/` or a repo-root name.
- **"(inferred)"** marks my reasoning rather than something the code or docs state.
- **Read via:** GitHub MCP. GitHub code search returns 0 hits for this repo because it is not indexed, so I read files individually.

## 0. Status of the pipeline

The pipeline's own notes say the CI workflow is not used. `CLAUDE.md`:

> The GitHub "GTNH dataset pipeline" workflow is a decoy (no runner). Never dispatch it.

The root `AGENTS.md` repeats this:

> The GitHub deploy and dataset workflows are decoys (no runner); never dispatch them.

Real rebuilds are done by hand in WSL, using scripts that are not in the repo:

- `~/run-both.sh`
- `~/rebuild-cokeoven.sh`
- `~/rebuild-rc2.sh`
- `~/copy-datasets.sh`
- `~/graft-sparge.js`
- `~/cmp-field.js`

Results are scp'd to a droplet at `/opt/shared/gtnh-datasets/<id>/`. Built datasets are gitignored (`/public/datasets/gtnh/`, `/.pipeline`).

**Workflow facts** (`.github/workflows/gtnh-dataset-pipeline.yml`):

- `runs-on: [self-hosted, Linux, X64, gtnh-export]`.
- Jobs: `detect`, `build`, `publish`, `deploy` ("Deploy site to exotiserver").
- "Generate normalized dataset" has `timeout-minutes: 360`.
- That step's env:
  - `GTNH_EXPORT_MAX_MEMORY: "6G"`
  - `GTNH_EXPORT_TIMEOUT_SECONDS: "21600"`
  - `GTNH_ATLAS_ICON_SIZE: "256"`
  - `GTNH_ATLAS_MAX_SIZE: "8192"`
  - `GTNH_RENDER_STACK_ICONS: "true"`
  - `GTNH_EXPORT_PACK_KIND: "client"`
  - `GTNH_SPLIT_SERVER_CLIENT_EXPORT: "true"`
  - `GTNH_ORACLE_STRICT: "true"`
  - `GTNH_EXPORT_DISABLE_CLIENT_UI_MODS: "true"`
- Container flags: `--memory=10g --memory-swap=12g --cpus=8 --shm-size=2g`, `NODE_OPTIONS=--max-old-space-size=8192`.

## 1. Getting a pack per version

### Version detection (`scripts/detect-gtnh-versions.mjs`)

The `CHANNEL` env selects the channel: `both` (the default, meaning stable plus daily), `stable` or `daily`. There is no experimental channel.

**Stable.** It reads GitHub releases of the modpack repo, up to 10 pages:
```
https://api.github.com/repos/GTNewHorizons/GT-New-Horizons-Modpack/releases?per_page=100&page=${page}
```
It takes the first release (the newest) that matches all of:

- `!draft`
- `!prerelease`
- `!/beta|alpha|rc|pre|nightly|daily|dev/i.test(\`${tag_name} ${name}\`)`

The label is the tag with `^GT-New-Horizons-` and `^v` stripped. It emits:
```
{id: `stable-${slug}`, channel: "stable", gtnhVersion: label, sourceKind: "github-release", sourceRef: tag_name, sourceUrl: html_url, publishedAt}
```

**Daily.** It reads DreamAssemblerXXL workflow runs:
```
https://api.github.com/repos/GTNewHorizons/DreamAssemblerXXL/actions/workflows/daily-modpack-build.yml/runs?status=success&per_page=10
```
It emits:
```
{id: `daily-${run_number}`, channel: "daily", gtnhVersion: `daily-${run_number}`, sourceKind: "github-actions-run", sourceRef: String(run.id), sourceUrl: run.html_url, publishedAt: run.updated_at}
```

**Rebuild rule.** A version is built only if:

- `FORCE_REBUILD` is set, or
- for stable, the id is not already in `datasets.manifest.json`, or
- for daily, the id differs from the manifest's latest daily.

**Outputs.** It writes `.pipeline/detected-versions.json`, plus GitHub outputs `matrix` and `has_versions`.

**Which versions are considered.** Only the newest stable release and the newest successful daily. There is no list of versions and no backfill.

- (inferred) The 2.9 datasets that exist (`local-2.9.0-rc-2`, beta-2) are betas or RCs. The stable regex excludes them, so they were built by hand from a local zip.
- `scripts/rebuild-manifest.mjs` assigns channels from the id prefix: `daily-`, then `stable-`, and anything else is `experimental`. So `local-*` ids count as "experimental".

### Download (`scripts/download-gtnh-pack.mjs <out.zip>`)

**Local override.** `GTNH_PACK_LOCAL_ZIP` copies a local zip and skips the network entirely. This is the path the WSL flow uses.

**Pack kind.** `GTNH_EXPORT_PACK_KIND` is `server` (the default) or `client`.

**Daily** (`channel === "daily" || sourceKind === "github-actions-run"`):
- URL: `https://api.github.com/repos/GTNewHorizons/DreamAssemblerXXL/actions/runs/${sourceRef}/artifacts`
- It picks the first non-expired artifact whose name contains `mmcprism-java17-25` (client) or `server-java17-25` (server).
- It downloads `archive_download_url` with the token's auth headers, so `GITHUB_TOKEN` is required.

**Stable.** It sends a HEAD request first:
```
client: https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_${encodeURIComponent(version)}_Java_17-25.zip
server: https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_${encodeURIComponent(version)}_Server_Java_17-25.zip
```
If the HEAD request fails, it falls back to:
```
process.env.GTNH_SOURCE_URL || `https://github.com/GTNewHorizons/GT-New-Horizons-Modpack/releases/download/${sourceRef}/${versionLabel}.zip`
```
(inferred, unverified) I did not check whether GTNH actually publishes such release assets.

### Unpacking (`scripts/run-gtnh-oracle-export.sh`)

1. It unzips into `$GTNH_INSTANCE_DIR/pack`.
2. `scripts/find-gtnh-instance-root.mjs` picks the instance directory by scoring, up to depth 5:

   | Directory contains | Score |
   |---|---|
   | `mods` | +5 |
   | `config` | +5 |
   | `scripts` | +3 |
   | a file matching `/start.*server\|serverstart/i` | +8 |
   | a file matching `/^forge.*\.jar$/i` | +4 |

3. If no root is found, it unzips the first nested `*.zip` (which covers the daily artifact zip-in-zip) into `pack-content/` and scores again.

**Caches:**
- `GTNH_PACK_CACHE_DIR` stores packs as `<id>-<kind>.zip`.
- `GTNH_ORACLE_BUILD_CACHE_DIR` caches the jar, keyed by the sha256 of the oracle project's files.
- `GTNH_CLIENT_RUNTIME_CACHE_DIR` caches the Mojang libraries and assets.

## 2. Running the game headless

### Docker image (`docker/Dockerfile`, whole file)

- **Stages:** `FROM azul/zulu-openjdk:17 AS jdk17` and `FROM eclipse-temurin:25-jdk-jammy AS jdk25`.
- **Base:** `FROM eclipse-temurin:21-jdk-jammy`, Ubuntu 22.04 Jammy.
- **apt packages:**
  ```
  ca-certificates curl git gnupg libasound2 libegl1 libgl1 libgl1-mesa-dri libglx-mesa0 libopenal1 libx11-6 libxcursor1 libxext6 libxi6 libxrandr2 libxrender1 libxtst6 libxxf86vm1 mesa-utils unzip xauth xvfb
  ```
- **Node:** Node 22 via `https://deb.nodesource.com/setup_22.x`.
- **JDKs copied in:** `COPY --from=jdk17 /usr/lib/jvm /opt/java/jvm17` and `COPY --from=jdk25 /opt/java/openjdk /opt/java/jdk-25`. `WORKDIR /workspace`.
- **Display:** Xvfb, started with `xvfb-run -a` only when `DISPLAY` is empty. No screen arguments are passed.
- **GL:** Mesa. (inferred) With no GPU passed into the container this is the llvmpipe software renderer; nothing selects it explicitly.
- **Fonts:** no font packages are installed. (inferred) Minecraft draws text with its own bitmap font from the assets, so none are needed.
- **Java at runtime:** whatever `java` is first on PATH, which in this image is Temurin 21 (inferred).
  - JDK 25 builds the oracle with `gradlew`.
  - JDK 17 is offered to Gradle as a toolchain through `-Dorg.gradle.java.installations.paths`, with auto-download off.
- **Image tag:** `scripts/run-dataset-in-docker.sh` tags it `gtnh-factory-flow-dataset:java21` and runs with:
  - `--shm-size=2g --memory=10g --memory-swap=12g --cpus=8`
  - `bash -lc 'npm install && node tools/dataset-pipeline/scripts/generate-dataset.mjs'`
  - The repo is mounted at `/workspace` and the datasets at `/datasets`.
  - The root `package.json` provides `pngjs`.

### Client launch (`scripts/prepare-forge-client-launch.mjs <instance-root> <runtime-dir>`)

This is a custom launcher; it does not use MultiMC or Prism. It writes `runtime-dir/launch-gtnh-client.sh` and prints its path.

**Mojang data:**
- Manifest: `https://piston-meta.mojang.com/mc/game/version_manifest_v2.json`, then the `1.7.10` version JSON.
- From that JSON it downloads the client jar to `versions/1.7.10/1.7.10.jar`, the libraries (linux natives with `${arch}`→`64`, unzipped into `natives/`) and the asset index.
- Asset objects come from `https://resources.download.minecraft.net/${hash.slice(0,2)}/${hash}`. A `virtual/legacy` copy is made when `index.virtual` is set.

**Pack libraries:**
- It reads every library listed in `patches/*.json` of the MultiMC/Prism instance. It looks for `patches/` up to 4 parent directories above the instance root.
- Each library is tried in order: the URL in the patch, `library.url`, `https://nexus.gtnewhorizons.com/repository/public/`, `https://maven.minecraftforge.net/`, `https://libraries.minecraft.net/`, `https://repo1.maven.org/maven2/`.
- It also fetches `net.minecraft:launchwrapper:1.12`.

**Classpath:**
- Built from runtime `libraries/`, the instance's `libraries/` and the client jar.
- LWJGL 2.9.1 jars are dropped.
- If Guava 17.0 is present, other Guava versions are dropped.

**Main class.** It picks `com.gtnewhorizons.retrofuturabootstrap.MainStartOnFirstThread`, or else `...Main`. These are the GTNH Java 17+ "lwjgl3ify" stack (inferred).

**Launch line**, abridged:
```
cd <instanceRoot>; export XDG_DATA_HOME=<runtime>/xdg-data
exec java -Xms4G -Xmx<GTNH_EXPORT_MAX_MEMORY|6G> -Dfile.encoding=UTF-8 \
  -Djava.system.class.loader=com.gtnewhorizons.retrofuturabootstrap.RfbSystemClassLoader \
  --enable-native-access=ALL-UNNAMED --add-opens=... (~35 opens) \
  -Djava.library.path=<natives> -Dorg.lwjgl.librarypath=<natives> -cp <classpath> <main> \
  --username GTNHFactoryFlow --version 1.7.10-Forge --gameDir <instanceRoot> --assetsDir <runtime>/assets \
  --assetIndex <versionInfo.assets> --uuid 00000000000000000000000000000000 --accessToken 0 \
  --userProperties '{}' --userType legacy --tweakClass cpw.mods.fml.common.launcher.FMLTweaker
```
This is an offline (legacy) account with no Mojang auth.

**AE2FC shim.** `scripts/install-ae2fc-nei-compat-shim.sh` runs for client runs only.
- If no mod jar contains `com/glodblock/github/nei/object/IRecipeExtractor.class`, it compiles no-op stubs with `javac -source 8 -target 8`.
- The stubs are `IRecipeExtractor`, `IRecipeExtractorLegacy`, `OrderStack`, `FluidRecipe` and `GregTech5RecipeExtractor`. They go into `mods/000-ae2fc-nei-compat-shim.jar`.
- The script has no comments explaining why. (inferred) Some mod references AE2FC's NEI API, and the API is missing from the pack.

### Server launch

The server start script is found with `-iname '*start*server*.sh' -o 'startserver*.sh' -o 'ServerStart*.sh'` at depth ≤2 and run with `bash`. Before that, the runner:

- writes `eula.txt` with `eula=true`;
- runs `sed -i 's/^online-mode=.*/online-mode=false/' server.properties`.

### Run supervision (`run-gtnh-oracle-export.sh`)

**Preparation:**
- It builds the oracle (`./gradlew --no-daemon build`).
- It deletes `*recex*.jar`, `*recipe*export*.jar` and `*gtnh*calc*oracle*.jar` from `mods/`, then copies the oracle jar in.
- With `GTNH_EXPORT_DISABLE_CLIENT_UI_MODS=true`, it moves only `visualprospecting-*.jar` to `mods/.disabled-for-oracle-export/`.

**JVM properties:**
- `JAVA_TOOL_OPTIONS` always gets `-Dgtnh.oracle.autorun=true -Dgtnh.oracle.outputDir=<raw>/oracle-records -Dgtnh.oracle.datasetVersionId=<id>`.
- When icons are on it adds `-Dgtnh.oracle.renderIcons=true -Dgtnh.oracle.iconDir=<raw>/rendered-icons -Dgtnh.oracle.iconCacheDir=$GTNH_ICON_CACHE_DIR -Dgtnh.oracle.iconSize=256 -Dgtnh.oracle.iconExportBatchSize=64 -Dgtnh.oracle.neiLayoutDir=<out>/textures/nei-layouts -Djava.awt.headless=false`.

**Memory:** `_JAVA_OPTIONS="... -Xms4G -Xmx${GTNH_EXPORT_MAX_MEMORY:-6G}"`. The client launch line sets the same flags.

**Process handling:** the runtime runs under `setsid` and logs to `<raw>/gtnh-runtime.log`.
- The script polls every 5 s for the newest `oracle-records/*.json` and waits for its size to stay stable.
- With icons on, it instead waits for the JVM to exit 0. The mod calls `exitJava(0)` after the icon queue drains.

**Fail-fast and retries:**
- `GTNH_EXPORT_FAIL_FAST_ON_FATAL_LOGS` (default true) aborts when the log matches `Fatal errors were detected during the transition|Minecraft ran into a problem! Report saved to:|---- Minecraft Crash Report ----|Caught exception from ...`.
- `GTNH_EXPORT_MAX_RUNTIME_RESTARTS` (default 2) restarts on exit code 137 or 134, or on OOM patterns in the log.
- Overall timeout: `GTNH_EXPORT_TIMEOUT_SECONDS` (default 21600, i.e. 6 h).

**After the run:**
1. Copy the export to `<raw>/oracle-export.json`.
2. `normalize-oracle-export.mjs <raw json> <out>/recipes.json`
3. `apply-texture-icons.mjs <instance> <out>/recipes.json <out>`
4. `compute-asset-fingerprint.mjs <instance> <out>/textures/${GTNH_EXPORT_PHASE:-runtime}-asset-fingerprint.json`

### When the export fires (oracle mod)

**`GtnhCalcOracleMod.java`:**
- The `FMLInitializationEvent` handler: if `-Dgtnh.oracle.autorun` is set and the side is client, it registers `ClientAutorunHandler`.
- The `FMLServerStartedEvent` handler: on a dedicated server, it calls `requestAutorunExport("server-started")`.
- The export runs on a non-daemon thread `gtnh-calc-oracle-export`.
- On failure it calls `exitJava(2)`.
- On success:
  - on the client with icons, it calls `ClientItemStackIconRenderer.exportQueuedIconsThen(...)` and then `exitJava(0)`;
  - otherwise it calls `exitJava(0)` directly.

**`ClientAutorunHandler.java`:**
- On `ClientTickEvent` END, it waits `Integer.getInteger("gtnh.oracle.autorunDelayTicks", 220)` ticks and for the texture manager and fontRenderer to be ready.
- Then it calls `requestAutorunExport("client-tick")`.

**No world on the client.** The client exports from the main menu and no world is created or joined. The exporter's comments say so:
- "MobsInfo only posts the per-mob registration events that fill that map when a world starts, and the client autorun sits at the main menu, so an empty map is processed here first."
- It also mentions "GT items reading the player in a main-menu export".

**Server world.** (inferred) The server creates its default world from `server.properties` on first start, because the trigger is `FMLServerStartedEvent`. No script configures a world.

### What "split server/client export" means (`scripts/generate-dataset.mjs`)

**When it is on:** `GTNH_SPLIT_SERVER_CLIENT_EXPORT` defaults to `!GTNH_CLIENT_EXPORT_COMMAND`. The workflow forces it to `true`.

**When it is off:** generate-dataset runs `GTNH_CLIENT_EXPORT_COMMAND` (default `bash tools/dataset-pipeline/scripts/run-gtnh-oracle-export.sh`) once, with `GTNH_INSTANCE_DIR=.pipeline/client-instance/<id>`.

**When it is on, there are two passes:**

1. **Server pass.**
   - Env: `GTNH_INSTANCE_DIR=.pipeline/server-instance/<id>`, `GTNH_EXPORT_PACK_KIND=${GTNH_SERVER_EXPORT_PACK_KIND:-server}`, `GTNH_EXPORT_PHASE=server`, `GTNH_RENDER_STACK_ICONS=false`, with `-Dgtnh.oracle.renderIcons` stripped from `JAVA_TOOL_OPTIONS`.
   - A dedicated server runs the full exporter, then normalize, and writes `textures/server-asset-fingerprint.json`.
2. **Client icon pass.** The client pass runs unless the server asset fingerprint equals the one in the previous dataset of the same channel, found under `GTNH_PREVIOUS_DATASETS_ROOT`. `GTNH_FORCE_CLIENT_ICON_EXPORT` forces it.
   - If it runs: `GTNH_INSTANCE_DIR=.pipeline/client-instance/<id>`, `GTNH_EXPORT_PACK_KIND=client`, `GTNH_EXPORT_PHASE=client`, `GTNH_RENDER_STACK_ICONS=true`. This is the full client export plus icons.
   - If it is skipped: `reuse-previous-icons.mjs` copies the icons over from the previous dataset.

**How the two passes differ:**
- The mod has no split flag. It runs every adapter on both sides.
- Client-only parts:
  - icons;
  - NEI backgrounds;
  - the `thaumcraft-nei-layouts` adapter, which is skipped on a server;
  - item tooltips on catalysts (inferred: `getTooltip` is client-side, and the machine-config parsing depends on tooltips).

(inferred) Both passes share `.pipeline/raw-export/<id>` and the same `<out>/recipes.json`. When the client pass runs, its newer `gtnh-oracle-<ts>.json` sorts last, and its normalize overwrites the server pass's `recipes.json`. So the server pass mainly serves to fingerprint the assets and skip the client pass when they are unchanged.

### Post-processing order in generate-dataset.mjs

1. Validate `recipes.json`. It must have `schemaVersion 1`, a matching `datasetVersionId` and `gtnhVersion`, and `sourceInfo.sourceId` other than `unknown`.
2. If the file is ≤ `GTNH_ICON_POST_PROCESS_MAX_DATASET_BYTES` (450,000,000), prune the rendered icons (`PRUNE_ATLAS_LIKE_ICONS=true`) and finalize them.
3. Build the resource index, then the recipe index.
4. Run `normalize-fluid-icon-alpha.mjs <out> --rename`.
5. `gzip -9` to `recipes.json.gz`.
6. Write `.pipeline/<id>.pipeline.json`.

(inferred, checked) `finalize-rendered-icons.mjs` deletes `textures/rendered/`. `normalize-fluid-icon-alpha.mjs` then exits early ("No rendered texture directory; nothing to normalize."), so in this script's order the fluid fix does nothing. `CLAUDE.md` makes this pass mandatory for manual rebuilds.

### Durations

The repo logs no actual run times. The only limits are ceilings:
- the 21600 s runtime timeout;
- the workflow step's 360 min;
- the 220-tick client autorun delay.

The only nearby numbers are counts:
- "363 mobs in 2.9" (commit `0b94514`);
- "re-minting ~37,000 ids" (`CLAUDE.md`);
- "RC-2's build keeps 271,187 of beta-2's 276,677 ids" (commit `ea67897`).

## 3. The oracle mod (`gtnh-calc-oracle/`)

### Build

- **Settings plugin:** `settings.gradle` uses `id 'com.gtnewhorizons.gtnhsettingsconvention' version '2.0.19'`, resolved from `https://nexus.gtnewhorizons.com/repository/public/`.
- **Build plugin:** `build.gradle` uses `id 'com.gtnewhorizons.gtnhconvention'`.
- **Gradle:** wrapper `gradle-9.2.1-bin.zip`.
- **`gradle.properties`:**
  - `gtnh.settings.blowdryerTag = 0.2.2`
  - `minecraftVersion = 1.7.10`, `forgeVersion = 10.13.4.1614`, `channel = stable`, `mappingsVersion = 12`
  - `enableModernJavaSyntax = jabel`
  - `usesMixins = false`
  - `usesShadowedDependencies = true` (minimized and relocated)
  - `modId = gtnhcalcoracle`, `modGroup = dev.gtnhplanner.calcoracle`
  - `generateGradleTokenClass = dev.gtnhplanner.calcoracle.Tags`
  - `disableSpotless`/`disableCheckstyle = true`
- **Dependencies** (`dependencies.gradle`):
  ```
  implementation("com.github.GTNewHorizons:GT5-Unofficial:5.09.54.20:dev")
  shadowImplementation("com.google.code.gson:gson:2.10.1")
  ```
  The comment says: "GTNH 2.9.0-beta-2 loads gregtech-5.09.54.20.jar … The older 5.09.52.258 pin no longer resolves at all: it drags in Thaumic_Exploration, whose pom asks for a CodeChickenLib:1.3.0 that GTNH's nexus has since unpublished."
- **History of the pin:**
  - `5f0e688` (2026-05-31): "Replace RecEx pipeline with GTNH oracle exporter".
  - `2870065` (2026-08-08): pin bumped from 5.09.52.258 to 5.09.54.20.
- **Sources:**
  - `src/main/java/dev/gtnhplanner/calcoracle/` contains `GtnhCalcOracleMod.java`, `ClientAutorunHandler.java` and `GtnhCalcOracleExporter.java` (171 KB, 3823 lines).
  - `icons/` contains `ClientItemStackIconRenderer.java`, `ClientFluidStackIconRenderer.java`, `ItemStackIconExporter.java` and `FluidStackIconExporter.java`.
  - `nei/` contains `ClientNeiLayoutBackgroundRenderer.java`.
  - `mcmod.info` has `"authorList": ["GTNH Factory Flow"]`.
- **Configuration:** all of it is JVM system properties `gtnh.oracle.*`. The Java code has no `System.getenv`. Properties:
  - `autorun`, `autorunDelayTicks` (220)
  - `outputDir` (default `GTNH-Calc-Oracle`), `datasetVersionId`
  - `renderIcons`, `iconDir`, `iconCacheDir`, `iconSize` (256), `iconExportBatchSize` (64), `iconProgressEvery` (256)
  - `maxIconRenderWarnings` / `maxFluidIconRenderWarnings` (50)
  - `neiLayoutDir`
  - `thaumcraftPlayer`
  - `beeCycleTicks` (550), `cropDropSamples` (256)

### Adapters

Each adapter is an entry in the export's top-level `adapters[]`:
```
{id, status, detected, subjectCount, recipeCount, durationMillis, warnings?:[t.toString()]}
```
- **Status values:** `computed` | `partial` | `missing` | `not_present`.
  - `not_present` means `detected:false`, because the mod's class or mod ID is absent.
  - GT and vanilla adapters use `missing` when they throw.
  - Mod adapters use `partial` when they throw or return nothing.
- **Failure handling:** each adapter is wrapped in `catch (Throwable)`. The exception is the ore dictionary, which has no try/catch, so a failure there aborts the export.

| id | Source | Output domain |
|---|---|---|
| `ore-dictionary` | `OreDictionary.getOreNames/getOres` | `oreDictionary.entries` |
| `gregtech-recipe-maps` | `RecipeMap.ALL_RECIPE_MAPS`, `GTRecipe` fields; catalysts from `GregTechAPI.METATILEENTITIES`; runtime variants by reflecting `gregtech.api.util.OverclockCalculator` | `gregtech.recipeMaps` |
| `minecraft-forge-crafting` | `CraftingManager` (vanilla and ore recipes) | `crafting.recipes` |
| `minecraft-furnace` | `FurnaceRecipes.smelting()` | `smelting.recipes` |
| `thaumcraft-nei-layouts` | client only; tcneiadditions / thaumcraftneiplugin NEI handlers, by reflection | `neiLayout` on Thaumcraft recipes |
| `thaumcraft-crafting` | `thaumcraft.api.ThaumcraftApi` recipe collections; research completed for a fake player | `thaumcraft.recipes` |
| `thaumcraft-essentia-smelting` | `ThaumcraftApi.objectTags`, `ThaumcraftCraftingManager` | `thaumcraft.recipes` (type `essentiaSmelting`) |
| `forestry-bee-species` | `AlleleManager.alleleRegistry` SPECIES | `forestryBees.species` |
| `ic2-crop-cards` | `ic2.api.crops.Crops.instance`, drops sampled through an `ICropTile` proxy | `ic2Crops.crops` |
| `cropsnh-crop-cards` | `com.gtnewhorizon.cropsnh.*` registry, by reflection | `cropsNhCrops` |
| `kubatech-eec-mobs` | `kubatech.loaders.MobHandlerLoader.recipeMap` (plus MobsInfo `processMobRecipeMap()`), EEC constants, InfernalMobs | `mobDrops` |
| `gregtech-ore-veins` | `gtneioreplugin.util.GT5OreLayerHelper` | `mining.veins` |
| `gregtech-small-ores` | `GT5OreSmallHelper` | `mining.smallOres` |
| `gregtech-underground-fluids` | `GT5UndergroundFluidHelper` | `mining.undergroundFluids` |

The mod itself writes no `oracle-report.json`. The normalizer writes `<datasetOut>/oracle/oracle-report.json`:
```
{schemaVersion, datasetVersionId, generatedAt, strict, adapterCount, adapters, recipeCount, runtimeEligibleRecipeCount, runtimeComputedRecipeCount, runtimeMissingRecipeCount, failures, adapterWarnings, notes}
```
`GTNH_ORACLE_STRICT` is read by the normalizer, not the mod. In strict mode the normalizer throws if any `oracleEligible` recipe has no runtime variants. The mod sets `oracleEligible`/`strict` to false only for EBF heat above 14701 K, with the warning "...a Godforge/high-heat blast adapter is required".

### Output files

- **`oracle-records/`:** the mod's `outputDir`. It holds one compact (not pretty-printed) JSON per run, named `gtnh-oracle-<yyyyMMdd-HHmmssSSS>.json`. No chunking.
  - `oracle-export.json` is the shell script's copy of that file.
- **`rendered-icons/`:** the `iconDir`. It holds one PNG per stack, plus `icon-map.json` and `fluid-icon-map.json`, each mapping stackKey to filename (`""` when a render failed).
  - The cache in `iconCacheDir` uses `stack-<sha1(key)>.png`.
- **`<out>/textures/nei-layouts/`:** files named `nei-<type>-<sha1(signature)[0:12]>.png`. They are referenced as `/datasets/gtnh/<id>/textures/nei-layouts/<file>`.

**Top-level JSON:**
```
{schemaVersion: 1, exporter: "gtnh-calculation-oracle", format: "dev.gtnhplanner.oracle.v1", generatedAt,
 minecraftVersion: "1.7.10", loadedMods: [sorted mod ids, no versions], adapters: [...], domains: [{id, ...}], recipeCount}
```
The pack version is not recorded.

**GT recipe map:**
```
{id: unlocalizedName, name: translateToLocal, sourceClass, catalysts?:[{resource(+tooltip[]), priority, sourceClass, multiblock}], icon?, recipes}
```

**GT recipe.** The mod skips recipes with `!mEnabled || mDuration < 0`. Fields:
- `id: sha1(map.unlocalizedName + ":" + index + ":" + recipe.toString()).substring(0,16)`. This is not stable across runs (see §4).
- `enabled`, `durationTicks = max(1, mDuration)`, `eut` (long), `specialValue`.
- `itemInputs`: carries `consumed:false` for zero-size stacks, `inputChance` (out of 10000) and `alternatives` (from `mOreDictAlt`).
- `itemOutputs`: carries `chance = chance/10000.0` when 0 < chance < 10000.
- `fluidInputs` (with `alternatives` from `mAltFluidInputs`) and `fluidOutputs`.
- `nonConsumedInputs`, from `mSpecialItems`.
- `fusionStartupEu`, only on `gt.recipe.fusionreactor`.
- On `gtpp.recipe.lftr.sparging`: `sparge*` fields.
- On `gtpp.recipe.fluidchemicaleactor` / `gtpp.recipe.oremill`: `wearingInputs`.
- `runtimeCalculation`:
  ```
  {sourceKind: "gregtech-overclock-calculator", status, oracleEligible, strict, variantFormat: "tierIndex,durationTicks,eut[,profile,configKey]", compactVariants, profile?}
  ```
  - Tiers run from ULV to MAX, using hard-coded voltages.
  - Profiles: `blast-furnace-heat`, `pyrolyse-coil`, `oil-cracker-coil`, `large-chemical-reactor-perfect`.
  - Coil keys come from a list of 14 hard-coded coils, cupronickel 1801 K to eternal 13501 K.

**"Multiblock configs"** amount to only two things: `catalysts[].multiblock` plus the tooltips, and the coil variants. The normalizer's `machine-configs.mjs` parses the tooltips.

**NEI layouts.** Only Thaumcraft recipes get a `neiLayout`:
```
{source: "gtnh-nei-handler", type, handlerClass, overlayIdentifier, slots:[{side, kind, slotIndex, x, y, resource}], canvas, backgroundImage?}
```
GT maps get catalysts but no slot layout.

**Other domains:**
- **Crafting:** `{id, className, type, width, height, inputs, output}`. (inferred) `width`/`height` are probably 0, because they are read through the MCP field name `recipeWidth`, which is SRG-renamed in a production client.
- **Smelting:** `{id, input, output}`.
- **Bees:** `{uid, name, input, products/specialty:[{resource, rawChance, chance}], cycleTicks}`.
- **IC2 crops:** variants `23-31-0`, `31-31-31` and `1-1-1`.
- **CropsNH:** includes `unlocalizedName`.
- **Mobs:** drops carry `chanceModifiers`.
- **Mining:** veins, smallOres and undergroundFluids, each with per-dimension data.

### Icons

**Item rendering** (`ClientItemStackIconRenderer.java`):
- Stacks are queued during the export and rendered afterwards, inside `GuiScreen.drawScreen`, in batches of `iconExportBatchSize` per frame.
- Each icon is drawn into an offscreen `new Framebuffer(ICON_SIZE, ICON_SIZE, true)`, read back with `glReadPixels` RGBA, flipped, and written as an ARGB PNG.
- **Size:** 256 px by default. The ortho canvas is 32 GUI units with the 16-unit item centered. (inferred) At 256 px the item therefore fills the central 128 px.
- **Draw path:** `ForgeHooksClient.renderInventoryItem`, falling back to `renderItemIntoGUI`. No count overlay. (inferred) No enchant glint, and animated textures are captured at whatever frame is current.
- **Post-fixes:** grey renders are tinted by GT `getRGBa`. Cells and capsules are composited over their empty base. Blank renders, and renders that are ≥50% magenta, are skipped.
- **GL state:** saved and restored per icon, including `glUseProgram(0)`, the matrix stack depth and texenv. The code comment says "every icon after it came out as a dark silhouette in the RC-2 export".

**No atlas.** One PNG per stack.

**Filenames:**
- Items: `safeName(displayName) + "-" + sha1(renderKey).substring(0,12) + ".png"`, where `renderKey = registry@damage#nbt`. The suffix is a hash of the key, not of the content.
- Fluids: `safeName(localizedName)-sha1(fluidName#nbt)[0:12].png`.

**Fluids** (`ClientFluidStackIconRenderer`) are drawn as `fluid.getIcon` (or else `getStillIcon`) from the block atlas, as a 16-unit quad tinted by `getColor`.

**Pipeline handling** of the rendered icons:
- `normalize-oracle-export.mjs` copies them to `<out>/textures/rendered/`.
- `prune-blank-rendered-icons.mjs` drops blank, magenta and "atlas-like" (all four corners visible) icons.
- `finalize-rendered-icons.mjs` copies them to `textures/icons/icon-<sha1(originalIconPath)[0:16]>.png` and deletes `rendered/`.
- `build-icon-atlas.mjs` (PNG pages of 8192², 256 px cells) exists but generate-dataset does not call it.
- `apply-texture-icons.mjs` fills icons that are still missing with raw 16 px textures from the mod jars (`assets/<ns>/textures/...`). It skips `gregtech:gt.metaitem.*`.

### Names and identity

**Items:**
- `registryId` is the raw `Item.itemRegistry.getNameForObject`, e.g. `gregtech:gt.metaitem.01`.
- `id` is the lowercased registry name plus `@meta` when meta ≠ 0.
- Also exported: `meta`, `amount`, `modId`, `nbt` (`stackTagCompound.toString()`), and `displayName = stack.getDisplayName()` (localized in the client's locale).

**Fluids:** `id = getFluid().getName()`, `displayName = getLocalizedName()`. Fluid NBT is not exported.

**Not recorded:** unlocalized names or translation keys for items or fluids. The exceptions are:
- the map `id` (an unlocalized map name), with `name` from `translateToLocal`;
- CropsNH `unlocalizedName`;
- the ore material `internalName`.

**After normalization:** the normalizer keeps `kind:id` (lowercased registry@meta) and `displayName`. NBT survives only as tooltip text `NBT: ...`.

### Licence

- The repo root `LICENSE` is MIT: "Copyright (c) 2026 Samiracle64", "Copyright (c) 2026 jackwrichards".
- There is no licence file in `tools/dataset-pipeline/` or `gtnh-calc-oracle/`, and no licence headers in the Java files.

## 4. Normalization

### Scripts (`scripts/`)

- **`detect-gtnh-versions.mjs`:** stable and daily detection (§1).
- **`download-gtnh-pack.mjs`:** fetches the pack zip (local, daily artifact, downloads.gtnewhorizons.com or the GH release fallback).
- **`find-gtnh-instance-root.mjs`:** scores the extracted directories to find the instance root.
- **`prepare-forge-client-launch.mjs`:** fetches Mojang and pack libraries and assets, and writes `launch-gtnh-client.sh`.
- **`install-ae2fc-nei-compat-shim.sh`:** compiles AE2FC NEI stub classes when they are missing.
- **`run-gtnh-oracle-export.sh`:** runs one export phase: build the mod, launch, supervise, normalize, texture icons, fingerprint.
- **`run-dataset-in-docker.sh`:** the local Docker driver (detect, then generate per version, then manifest).
- **`generate-dataset.mjs`:** the orchestrator: split passes, validate, icons, indexes, gzip, pipeline record.
- **`normalize-oracle-export.mjs`:** raw export to `recipes.json`, plus `oracle/oracle-report.json` and `textures/rendered/`.
  - CLI: `<oracle.json> <recipes.json>`.
  - Env: `GTNH_DATASET_VERSION_ID`, `GTNH_DATASET_VERSION_LABEL`, `GTNH_RENDERED_ICON_DIR`, `GTNH_ORACLE_STRICT`.
  - Output top level:
    ```
    {schemaVersion:1, datasetVersionId, gtnhVersion, sourceInfo:{sourceId:"gtnh-oracle", sourceVersion, generatedAt, notes}, resources, recipes, oreDictionary, recipeMaps, recipeMapIcons, machineHandlerIcons, generatedAt}
    ```
- **`machine-configs.mjs`:** a library. It turns catalysts and tooltips into `machineConfigControls`/`machineHandlers`, folding singleblock tiers and parsing multiblock tooltip stats.
- **`machine-wiki-stats.mjs`:** a hardcoded stats table ("Source: wiki.gtnewhorizons.com … stopgap"). It does no fetching.
- **`eec-drops.mjs`:** replays EEC drop chance modifiers ("kubatech MobHandlerLoader.MobEECRecipe.generateOutputs, GT5U 5.09.54.20, over MobsInfo 0.5.18").
- **`sparge-byproducts.mjs`:** expected Sparge Tower byproducts (`MTESpargeTower.randomizeByproducts`), appended after the exported slots.
- **`carry-recipe-ids.mjs`:** carries the previous dataset's recipe ids into a new build.
- **`build-resource-index.mjs`:** rewrites `recipes.json` in place with a `resourceIndex` (catalog sorted by recipe count; item-level alternatives only).
- **`build-recipe-index.mjs`:** writes:
  - `recipes-shards/shard-NNNN.json.gz` (`GTNH_RECIPE_SHARD_SIZE`, default 250)
  - `recipe-index.json.gz`
  - `recipe-lookup-index.json.gz`
  - `resource-index.json.gz`
- **`apply-texture-icons.mjs`:** raw mod-jar textures for resources without icons; writes `textures/icon-report.json`.
- **`prune-blank-rendered-icons.mjs`**, **`finalize-rendered-icons.mjs`**, **`reuse-previous-icons.mjs`:** icon post-processing (§3).
- **`build-icon-atlas.mjs`** / **`explode-icon-atlas.mjs`:** pack icons into an atlas and back. Not used by generate-dataset.
- **`normalize-fluid-icon-alpha.mjs`:** rebuilds fluid icons under 20% mean alpha as opaque chips. `--rename` gives them a new content-hash name and byte-patches every artifact (textures are served `immutable, max-age=1yr`).
- **`icon-utils.mjs`:** a shared helper library (read/write gz, dominant colour, etc.).
- **`compute-asset-fingerprint.mjs`:** sha256 over `mods/`, `resourcepacks/`, `config/`, `scripts/` (`relPath\0size\0bytes\0`). Writes `{schemaVersion, generatedAt, hash, fileCount, roots}`.
- **`dataset-checksum.mjs`:** sha256 over `name\0sha256(file)` of the four published `.gz` files.
- **`dataset-json-writer.mjs`:** a streaming writer, one array element per line. Other scripts rely on that line layout.
- **`rebuild-manifest.mjs`:** writes `datasets.manifest.json`:
  ```
  {schemaVersion:1, latestStableVersion, latestDailyVersion, versions:[{id, gtnhVersion, channel, publishedAt, ...paths, checksumSha256, sourceInfo}]}
  ```
  It keeps only the newest daily and sorts newest pack first.
- **`generate-bee-production-catalog.mjs`:** regex-parses local GTNH mod sources (`GTNH_SOURCE_ROOT`, default `.pipeline/gtnh-full`) into `data/bee-production-catalog.json`. Nothing in the repo populates that source checkout.
- **Tests:**
  - `*.test.mjs` for `build-resource-index`, `dataset-checksum`, `machine-configs`, `normalize-fluid-icon-alpha`, `normalize-oracle-export`, `singleblock-tiers` and `sparge-byproducts`.
  - `__fixtures__/singleblock-catalysts.json`: 53 maps of catalysts, with raw ids like `gregtech:gt.blockmachines@12699`.

### Recipe ids (`normalize-oracle-export.mjs`)

**GT recipes** use a content hash:
```js
const slotKey = (entry) => [entry.kind, entry.id,
  entry.consumeChance ? Math.round(entry.amount / entry.consumeChance) : entry.amount,
  entry.consumed === false ? "nc" : "", entry.chance ?? ""].join("|");
crypto.createHash("sha1").update(JSON.stringify({ map: recipeMapId,
  inputs: recipe.inputs.map(slotKey).sort(), outputs: recipe.outputs.map(slotKey).sort(),
  durationTicks, eut, specialValue })).digest("hex").slice(0, 16)   // duplicates get "-2", "-3"... per map:hash in export order
recipeId(...parts) = `oracle:${datasetVersionId}:${parts.map(slug).filter(Boolean).join(":")}`
// GT: recipeId("gregtech", recipeMap.id, stableId) -> oracle:<datasetVersionId>:gregtech:gt-recipe-blastfurnace:<16hex>[-N]
// source.rawRecipeId = `${recipeMap.id}:${stableId}` (no version)
```

**What is hashed:**
- the map's unlocalized id;
- per slot: kind, canonical id, amount (fluids in L), the non-consumed flag and the output chance (0..1), with slots sorted;
- ticks, EU/t (negatives clamped to 0) and specialValue.

**What is not hashed:** names, NBT, alternatives, NEI data, the appended sparge outputs and `fusionStartupEu`.

**Why the hash exists.** The doc comment explains that the oracle's own id hashed `GTRecipe.toString()`, "which GTRecipe never overrides: a JVM identity hash, different on every export".

**Second de-duplication.** `recipeSignature` (machineType plus inputs and outputs, without ticks or EU) drops later duplicates. (inferred) A pair that differs only in ticks or EU therefore loses its second member.

**Other kinds** use exporter keys, slugged:
- `crafting:<type>:<raw id>`
- `smelting:<raw id>`
- `thaumcraft:<type>:<raw id>`
- `forestry-bee:<species uid>`
- `ic2-crop:<owner>:<id>`
- `cropsnh-crop:cropsnh:<id>`
- `kubatech-eec:<key>`
- `ore-vein:<id>`, `small-ore:<id>`, `underground-fluid:<fluidId>`
- The Tank uses `gregtech:planner.tank:<parent hash>`.
- The fallback is sha1 of the raw JSON, `[0:12]`.

**Resource ids:**
- Items: lowercased `ns:name@meta`. Fluids: the Forge fluid name.
- Oredict slots become `oredict:<firstName>` with `alternatives`.
- Choice slots become `choice:<hash12>`.

### carry-recipe-ids.mjs

```
node carry-recipe-ids.mjs <previous recipes.json[.gz]> <new recipes.json> [report.json]
```
It runs after normalize and before the indexes, and rewrites the new file in place.

Header comment: "A fresh oracle export re-mints recipe ids: every id carries the dataset version, and crafting, furnace, thaumcraft and other recipes are numbered in an order the game does not keep."

**Pass 1, exact content.** It reuses a not-yet-used previous id whose `contentKey` matches:
```js
JSON.stringify([category, kind, machineKey(recipe), specialValue ?? null, durationTicks ?? null, eut ?? null,
  inputs.map(e => [e.kind, e.id, e.amount ?? "", e.consumed === false ? "nc" : "", e.chance ?? ""].join("|")).sort(),
  outputs.map(e => [e.kind, e.id, e.amount ?? "", "", e.chance ?? ""].join("|")).sort()])
```

**`machineKey`:**
- For GregTech it is the map from `source.rawRecipeId`, with `gtpp.recipe.*` mapped to `gt.recipe.*` and `MAP_RENAMES` mapping `gtpp.recipe.cokeoven` to `gt.recipe.industrialcokeoven`. The comment: "GT++ merged into GregTech in 2.9.0-RC-1 … Display names changed too … so names are not used".
- Otherwise it is `machineType` lowercased to alphanumerics.

**Pass 2, identity.** It applies to the categories `forestry-bee`, `ic2-crop`, `cropsnh-crop`, `kubatech-eec`, `ore-vein`, `small-ore` and `underground-fluid`. They match on `category|id` with the `oracle:<ver>:` prefix stripped.

**Kept ids** keep their old dataset prefix. New or changed recipes keep their new ids.

**Report:** `{previous, counts{category:{kept, keptByIdentity, new, gone}}, totals, keptByIdentity:[ids], gone:[ids]}`. `CLAUDE.md` says the RC-2 report lives at `oracle/recipe-id-carry.json`.

### "Graft"

The term appears only in `CLAUDE.md`. No script in the repo implements it.

> A fresh export is NOT deterministic: crafting, furnace, bee, crop and essentia recipes reorder, re-minting ~37,000 ids. When an export only ADDS fields, graft them onto the published export (`~/graft-sparge.js`, matching recipes by content key) and confirm with a shard diff (`~/cmp-field.js`). The 2.9 export in WSL is such a graft.

So a graft copies new per-recipe fields from a fresh export onto the previously published raw export, matching by content key. That keeps every id and avoids a full re-export. Commit `94fad69` (Sparge/LFTR) notes "the graft that keeps a rebuild to the fields that changed".

### data/

`data/bee-production-catalog.json` (373 KB) is the only file. Its schema below is inferred from the generator; I did not read the file itself:
```
{schemaVersion:1, generatedFrom, baseCycleTicks:550, productionFormula:"Forestry Bee.getFinalChance(...)",
 species:[{id, displayName, source, aliases, climate, jubilance, products:[{kind, id, displayName, tooltip?, chance, role}]}]}
```
The sources it parses are Forestry, ExtraBees, MagicBees, GT, GT++ and Avaritia. (inferred) The normalizer does not read it: `normalize-oracle-export.mjs` contains no reference to it, and I did not search `src/`.

## 5. What ties the oracle to GTNH 2.9

**Compile-time imports** in `GtnhCalcOracleExporter.java`:
```
gregtech.api.enums.StoneType; gregtech.api.interfaces.IOreMaterial; gregtech.api.interfaces.IStoneType;
gregtech.api.recipe.RecipeMap; gregtech.api.recipe.RecipeMapBackend; gregtech.api.util.GTRecipe;
gregtech.api.util.GTRecipeConstants; gtneioreplugin.util.{DimensionHelper, GT5OreLayerHelper, GT5OreSmallHelper, GT5UndergroundFluidHelper, OreVeinLayer}
```
There is also an inline `gregtech.api.metatileentity.implementations.MTEMultiBlockBase`.

These are the GT5u names after the recipe-map API rework, the `GT_` prefix removal and the MTE renames, plus the ore-material/stone-type rework and the NEI ore plugin bundled into GT. (inferred, unverified which pack first shipped each) Pre-2.7-era packs that use `GT_Recipe`/`GT_Recipe_Map` will not link. Most uses sit in try/catch, so they would probably fail as `missing`/`partial` adapters rather than crash. That depends on JVM verification.

**Reflective, soft-failing lookups:**
- `OverclockCalculator`, with exact signatures: `setRecipeEUt(long)`, `setDuration(int)`, `setParallel(int)`, `setHeatOC`, `setDurationModifier(double)`, …
- GT++ classes: `gtPlusPlus.xmod.gregtech.common.tileentities.machines.multi.production.chemplant.MTEChemicalPlant`, `...multi.processing.MTEIsaMill`, `gtPlusPlus.core.item.chemistry.general.ItemGenericChemBase`, `gtPlusPlus.xmod.gregtech.api.enums.GregtechItemList`.
- kubatech: `kubatech.loaders.MobHandlerLoader`, `kubatech.tileentity.gregtech.multiblock.MTEExtremeEntityCrusher`, MobsInfo `com.kuba6000.mobsinfo.loader.MobRecipeLoader`.
- CropsNH: `com.gtnewhorizon.cropsnh.*`.
- Thaumcraft NEI add-ons: `ru.timeconqueror.tcneiadditions`, `com.djgiannuzz.thaumcraftneiplugin`.

**Exact map-id string matches:**
- `"gt.recipe.fusionreactor"`
- `"gtpp.recipe.lftr.sparging"`, `"gtpp.recipe.fluidchemicaleactor"`, `"gtpp.recipe.oremill"`
- profiles on `gt.recipe.blastfurnace`, `gt.recipe.pyro`, `gt.recipe.craker`/`cracker`, `gt.recipe.largechemicalreactor`

(inferred) `carry-recipe-ids.mjs` says the `gtpp.recipe.*` maps became `gt.recipe.*` in 2.9.0-RC-1. If so, the sparge and wear extras would silently stop matching on RC packs, because the checks use `.equals` on the old ids.

**Build pin:** GT5-Unofficial `5.09.54.20:dev`, the GT that 2.9.0-beta-2 ships.

**Production-name risk (inferred):** reflective MCP names (`recipeWidth`, `thePlayer`, `getCommandSenderName`) probably fail under SRG names. Only `resetTessellator` handles both (`isDrawing`/`field_78415_z`).

**Normalizer and pipeline:**
- `normalize-oracle-export.mjs`: "2.9 keeps cell fills/empties in the canner map; 2.8.4 and earlier had them in their own fluidcanner map." The code matches `gt.recipe.canner || gt.recipe.fluidcanner`.
- `machine-configs.mjs` hardcodes 2.9 block metas and classes: coil heats on `gregtech:gt.blockcasings5@0..13`, pipe casings `gt.blockcasings2@12-15`, item pipes `gt.blockcasings11@0-7`, solenoids `gt.blockcasings.cyclotron_coils@0-10`, `MTEChemicalPlant`/`MTEMultiAutoclave`, and tooltip phrasings.
- `eec-drops.mjs` pins "GT5U 5.09.54.20, over MobsInfo 0.5.18".
- `generate-bee-production-catalog.mjs` hardcodes source paths and the comb order.

**2.8.4 history:**
- `912b899` (2026-08-23) hid 2.8.4 from the version picker through `HIDDEN_DATASET_VERSION_IDS`.
- `1bd92b2` (2026-08-26) added to AGENTS.md: "2.8.4 support is DROPPED (Jack, 2026-08-26): only 2.9 is supported. Its dataset was retired from the droplet to `/opt/shared/gtnh-datasets-retired/` and removed from the manifest and the systemd prewarm. Do not rebuild, republish, or re-prewarm it."
- Before that, 2.8.4 builds went to `~/gtnh-export/datasets-284/gtnh/<id>`.
- `rebuild-manifest.mjs`: "sorting by publishedAt once handed everyone 2.8.4 because it happened to be re-normalized a few minutes after 2.9."
- `f1f8eba`: "The Tank also mirrors 2.8.4's fluidcanner map".
- `0e2996a`: "2.8.4 spells the manager 'Crop Manager (LV)' and has no Industrial Farm".
- `CLAUDE.md`: "Only 2.9 is supported; 2.8.4 is retired."
- (inferred) Nothing shows whether the 2.8.4 dataset came from this oracle under the old GT 5.09.52.258 pin or from RecEx.

**Dataset ids seen:** `local-2.9.0-rc-2`, which carries beta-2's ids. The stable channel's regex would never select a 2.9 beta or RC.
