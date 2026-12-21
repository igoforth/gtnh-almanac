# GT5-Unofficial, NEI, BlockRenderer6343, and lwjgl3ify API eras across all 20 stables (2.4.0–2.9.3)

Checked: 2026-12-21. Mod versions come from `GTNewHorizons/DreamAssemblerXXL` release manifests (`releases/manifests/old/` at `fb179da7` for 2.4.0–2.5.0, `releases/manifests/` at `fb179da7` for 2.5.1–2.8.3, and `master` for 2.8.4–2.9.3). Every class, field, and method signature below was verified with `javap` against the corresponding `-dev.jar` from `nexus.gtnewhorizons.com` or GitHub releases.

---

## 1. Mod versions across the 20 stables

| Release | GT5-Unofficial | NotEnoughItems | GTplusplus | BlockRenderer6343 | StructureLib | Chisel | lwjgl3ify | GuideNH | ChromaticTooltips |
|---|---|---|---|---|---|---|---|---|---|
| 2.4.0 | 5.09.43.192 | 2.3.83-GTNH | 1.9.85 | 1.0.3 | 1.2.8 | 2.11.4-GTNH | 1.4.2 | — | — |
| 2.4.1 | 5.09.44.25 | 2.4.3-GTNH | 1.10.11 | 1.0.3 | 1.2.9 | 2.11.4-GTNH | 1.5.1 | — | — |
| 2.5.0 | 5.09.44.107 | 2.4.13-GTNH | 1.10.53 | 1.0.5 | 1.2.9 | 2.12.3-GTNH | 1.5.7 | — | — |
| 2.5.1 | 5.09.44.110 | 2.4.13-GTNH | 1.10.54 | 1.0.6 | 1.2.9 | 2.12.3-GTNH | 1.5.7 | — | — |
| 2.6.0 | 5.09.45.163 | 2.5.27-GTNH | 1.11.58 | 1.1.6 | 1.3.1 | 2.14.1-GTNH | 2.0.7 | — | — |
| 2.6.1 | 5.09.45.168 | 2.5.28-GTNH | 1.11.63 | 1.2.8 | 1.3.1 | 2.14.1-GTNH | 2.0.9 | — | — |
| 2.7.0 | 5.09.50.103 | 2.6.51-GTNH | (merged) | 1.2.16 | 1.3.6 | 2.15.3-GTNH | 2.1.5 | — | — |
| 2.7.1 | 5.09.50.111 | 2.6.52-GTNH | (merged) | 1.2.16 | 1.3.6 | 2.15.4-GTNH | 2.1.5 | — | — |
| 2.7.2 | 5.09.50.114 | 2.6.53-GTNH | (merged) | 1.2.16 | 1.3.6 | 2.15.5-GTNH | 2.1.5 | — | — |
| 2.7.3 | 5.09.50.118 | 2.6.54-GTNH | (merged) | 1.2.16 | 1.3.6 | 2.15.5-GTNH | 2.1.9 | — | — |
| 2.7.4 | 5.09.50.119 | 2.6.54-GTNH | (merged) | 1.2.16 | 1.3.6 | 2.15.5-GTNH | 2.1.9 | — | — |
| 2.8.0 | 5.09.51.470 | 2.7.91-GTNH | (merged) | 1.3.16 | 1.4.23 | 2.16.13-GTNH | 2.1.15 | — | — |
| 2.8.1 | 5.09.51.476 | 2.8.19-GTNH | (merged) | 1.3.17 | 1.4.23 | 2.16.14-GTNH | 2.1.16 | — | — |
| 2.8.2 | 5.09.51.481 | 2.8.40-GTNH | (merged) | 1.3.17 | 1.4.23 | 2.16.15-GTNH | 2.1.16 | — | — |
| 2.8.3 | 5.09.51.482 | 2.8.40-GTNH | (merged) | 1.3.17 | 1.4.23 | 2.16.15-GTNH | 2.1.16 | — | — |
| 2.8.4 | 5.09.51.482 | 2.8.44-GTNH | (merged) | 1.3.17 | 1.4.23 | 2.16.15-GTNH | 2.1.16 | — | — |
| 2.9.0 | 5.09.54.265 | 2.8.171-GTNH | (merged) | 1.4.25 | 1.4.47 | 2.17.34-GTNH | 3.0.42 | 1.3.55 | 1.0.36-GTNH |
| 2.9.1 | 5.09.54.275 | 2.8.175-GTNH | (merged) | 1.4.25 | 1.4.47 | 2.17.37-GTNH | 3.1.0 | 1.3.58 | 1.0.38-GTNH |
| 2.9.2 | 5.09.54.277 | 2.8.176-GTNH | (merged) | 1.4.25 | 1.4.47 | 2.17.38-GTNH | 3.1.0 | 1.3.60 | 1.0.38-GTNH |
| 2.9.3 | 5.09.54.279 | 2.8.178-GTNH | (merged) | 1.4.26 | 1.4.47 | 2.17.39-GTNH | 3.1.0 | 1.3.61 | 1.0.39-GTNH |

`GTplusplus`, `TecTech`, `GoodGenerator`, and `KubaTech` all merged into `GT5-Unofficial` in **2.7.0** (`5.09.50.103`). `GuideNH` and `ChromaticTooltips` arrived in **2.9.0**.

---

## 2. GregTech API eras (Q4)

There are **four** distinct binary ABIs for `gregtech-maps` across the 20 stables:

### Era 4 — `rework` (2.9.0–2.9.3, daily; GT `5.09.54.265`+)
- Classes: `RecipeMap` (`ALL_RECIPE_MAPS`, `unlocalizedName`, `getAllRecipes()`), `GTRecipe`, `GTRecipe$GTRecipe_WithAlt`, `GregTechAPI`, `RecipeMapWorkable`, `MTEMultiBlockBase`, `MTETooltipMultiBlockBase`, `IRecipeMetadataStorage`, `RecipeMetadataKey`.
- Distinguishing members (absent in Era 3):
  - `GTRecipe.mInputChances`, `mOutputChances`, `mFluidInputChances`, `mFluidOutputChances` (replaces `mChances`).
  - `GTRecipe.mAltFluidInputs` (`FluidStack[][]`).
  - `GTRecipe$GTRecipe_WithAlt.mOreDictIds` (`int[]`).
  - `RecipeMapWorkable.isDeprecated()`.
- Marker check: `gregtech.api.util.GTRecipe` has field `mOutputChances`.

### Era 3 — `post-rename` (2.7.0–2.8.4; GT `5.09.50.103`–`5.09.51.482`)
- Same class names as Era 4 (`RecipeMap`, `GTRecipe`, `GTRecipe_WithAlt`, `GregTechAPI`, `RecipeMapWorkable`, `MTEMultiBlockBase`, `MTETooltipMultiBlockBase`, `IRecipeMetadataStorage`, `RecipeMetadataKey`).
- Differences from Era 4:
  - Output item chances live in `GTRecipe.mChances` (`int[]`); no input chances, no fluid chances, no `mAltFluidInputs`, no `mOreDictIds`.
  - `RecipeMapWorkable` has no `isDeprecated()` method.
- Note: `5.09.50.103`–`5.09.51.482` are binary-identical across every field/method `gregtech-maps` reads.
- Marker check: `gregtech.api.util.GTRecipe` exists (and lacks `mOutputChances`).

### Era 2 — `pre-rename` (2.5.0–2.6.1; GT `5.09.44.107`–`5.09.45.168`)
- `RecipeMap`, `RecipeMapWorkable`, `IRecipeMetadataStorage`, and `RecipeMetadataKey` exist, **before** the Great Underscore Removal in 2.7.0.
- Class names with underscores: `GT_Recipe`, `GT_Recipe$GT_Recipe_WithAlt`, `GregTech_API`, `GT_MetaTileEntity_MultiBlockBase`, `GT_MetaTileEntity_TooltipMultiBlockBase`.
- Chances in `GT_Recipe.mChances` (outputs only); no `mAltFluidInputs`, no `mOreDictIds`, no `RecipeMapWorkable.isDeprecated()`.
- Subtlety: `GT_Recipe_WithAlt.mOreDictAlt` is **package-private** in 2.5.0–2.5.1 (`5.09.44.107–110`) and `public` in 2.6.0–2.6.1 (`5.09.45.163–168`) — read via `Reflect.field` so both work.
- `GTplusplus` 1.10.53–1.11.63 registers its maps through `RecipeMap` (`ALL_RECIPE_MAPS`).
- Marker check: `gregtech.api.recipe.RecipeMap` and `gregtech.api.util.GT_Recipe` both exist.

### Era 1 — `legacy` (2.4.0–2.4.1; GT `5.09.43.192`–`5.09.44.25`)
- Before the `RecipeMap` rework:
  - Maps: `GT_Recipe$GT_Recipe_Map.sMappings` (`Collection<GT_Recipe_Map>`), map id `mUnlocalizedName`, recipes `mRecipeList` (`Collection<GT_Recipe>`).
  - `GTplusplus` 1.9.85–1.10.11 registers its maps as `GT_Recipe_Map` instances into `sMappings`.
  - Recipes: `GT_Recipe` (`mInputs`, `mOutputs`, `mFluidInputs`, `mFluidOutputs`, `mChances`, `mSpecialItems`, `mDuration`, `mEUt`, `mSpecialValue`, `mEnabled`, `mHidden`, `mFakeRecipe`), `GT_Recipe_WithAlt.mOreDictAlt` (package-private, read via reflection). No `IRecipeMetadataStorage`.
  - Catalysts: `GregTech_API.METATILEENTITIES` (`IMetaTileEntity[]`). No `RecipeMapWorkable`; instead:
    - `GT_MetaTileEntity_BasicMachine.getRecipeList()` → `GT_Recipe_Map`
    - `GT_MetaTileEntity_BasicGenerator.getRecipes()` → `GT_Recipe_Map`
    - `GT_MetaTileEntity_MultiBlockBase.getRecipeMap()` → `GT_Recipe_Map`
- Marker check: `gregtech.api.util.GT_Recipe$GT_Recipe_Map` exists.

---

## 3. NotEnoughItems API across 2.4.0–2.9.3 (Q5)

Every NEI version from `2.3.83-GTNH` (2.4.0) through `2.8.178-GTNH` (2.9.3) already exposes:
- `IRecipeHandler.getHandlerId()` and `getOverlayIdentifier()`
- `RecipeCatalysts.getRecipeID(IRecipeHandler)` and `getRecipeCatalysts(IRecipeHandler)`
- `GuiCraftingRecipe.craftinghandlers` and `serialCraftingHandlers`
- `GuiRecipeTab.getHandlerInfo(IRecipeHandler)` and `DEFAULT_HANDLER_INFO`
- `StackInfo.getFluid(ItemStack)`
- `ItemList.items` and `ItemList.loadFinished`
- `GuiContainerManager.itemDisplayNameMultiline`, `applyItemCountDetails`, `instanceTooltipHandlers`, `addObjectHandler`, `objectHandlers`

Only **two** NEI changes matter:
1. **`IRecipeHandler.getResultStacks(int)`** was added in `2.8.175-GTNH` (**2.9.1**). On `2.3.83-GTNH` through `2.8.171-GTNH` (**2.4.0–2.9.0**), calling it throws `NoSuchMethodError` (a `LinkageError`, *not* `AbstractMethodError`). `NeiPass.java` must catch `LinkageError` (not only `AbstractMethodError`) to fall back to `getResultStack(int)`.
2. **`StackInfo.isFluidDisplayItem(ItemStack)`** and `codechicken.nei.item.ItemFluidDisplay` were added in `2.8.171-GTNH` (**2.9.0**). `FluidDisplays.java` already catches `Throwable` on `isFluidDisplayItem`, and must add `gregtech.common.items.GT_FluidDisplayItem` to `KNOWN` for 2.4.0–2.6.1.

### GT NEI handler differences in `NeiPass.java`
- Handler class: `gregtech.nei.GT_NEI_DefaultHandler` (2.4.0–2.6.1) vs `gregtech.nei.GTNEIDefaultHandler` (2.7.0–2.9.3).
- Positioned stack class: `...$FixedPositionedStack` under whichever handler class is present.
- Map id lookup (`gtMap`):
  - 2.5.0–2.9.3: `recipeCategory.recipeMap.unlocalizedName` (or `recipeMap.unlocalizedName`).
  - 2.4.0–2.4.1: superclass `gregtech.nei.RecipeMapHandler.mRecipeMap` → `mUnlocalizedName`.
- `FixedPositionedStack`:
  - `chance` field is `chance` in 2.9.0+, `mChance` in 2.4.0–2.8.4.
  - `isInput()` exists only in 2.9.0+; in 2.4.0–2.8.4 `CachedDefaultRecipe.getOtherStacks()` returns `mOutputs` directly, so every `FixedPositionedStack` from `getOtherStacks` is an output when `isInput()` is absent.

---

## 4. Other collectors across 2.4.0–2.9.3

### `structures` (`BlockRenderer6343` + `StructureLib`)
- `StructureLib` 1.2.8–1.4.47: `StructureLibAPI.getDefaultHologramItem()`, `IConstructable.construct`, `ISurvivalConstructable.survivalConstruct(ItemStack, int, ISurvivalBuildEnvironment)`, `IConstructableProvider.getConstructable`, `ISurvivalBuildEnvironment.create`, `ChannelDataAccessor.setChannelData` are **unchanged across all 20 stables**. (`IChannelDefinition` arrived in 1.4.47 / 2.9.0 and is already optional.)
- `BlockRenderer6343`:
  - `1.3.16–1.4.26` (**2.8.0–2.9.3**): `blockrenderer6343.integration.gregtech.GTNEIMultiblockHandler`, `TrackedDummyWorld` (with `hasChanged()`, JOML `Vector3f` `getMinPos`/`getMaxPos`), `BRUtil.FAKE_PLAYER`, `ConstructableData`. Matches current `Construction.java` directly.
  - `1.2.16` (**2.7.0–2.7.4**): `GTNEIMultiblockHandler` (`multiblocksList`, `getConstructableStack`), `TrackedDummyWorld` (LWJGL `Vector3f`, no `hasChanged()`), fake player via `GuiMultiblockHandler.createFakeBuilder` / `fakeMultiblockBuilder` (no `BRUtil`), no `ConstructableData`.
  - `1.2.8` (**2.6.1**): `blockrenderer6343.integration.gregtech.GT_NEI_MultiblockHandler` (`multiblocksList`, no `getConstructableStack`), `GUI_MultiblockHandler.createFakeBuilder`.
  - `1.0.3–1.1.6` (**2.4.0–2.6.0**): `blockrenderer6343.integration.nei.GT_NEI_MultiblocksHandler` (`multiblocksList`), `GT_GUI_MultiblocksHandler.fakeMultiblockBuilder`.
- `Construction.Updates`: `GTMod` (2.7.0+) vs `GT_Mod` (2.4.0–2.6.1); `RunnableMachineUpdate` exists in 2.7.0+ and is absent in 2.4.0–2.6.1 (already optional).

### `tooltips` (`Hover.java` + `lwjgl3ify`)
- `lwjgl3ify` 3.0.42–3.1.0 (**2.9.0–2.9.3**): SDL backend with `org.lwjglx.input.Keyboard.sdlKeyPressedArray` — works today.
- `lwjgl3ify` 1.4.2–2.1.16 (**2.4.0–2.8.4**): GLFW backend; `org.lwjglx.input.Keyboard.isKeyDown(int)` calls `GLFW.glfwGetKey(Display.getWindow(), KeyCodes.lwjglToGlfw(key))` directly, with no Java key array. `org.lwjglx.input.Mouse` keeps the same `x`, `y`, `latestX`, `latestY` fields. To hold Shift/Ctrl on 2.4.0–2.8.4, `Hover.java` needs a GLFW/X11 key-event path (e.g., synthetic X11 `KeyPress`/`KeyRelease` via `XSendEvent` + `GLFW.glfwPollEvents()`).
- `ChromaticTooltips` arrived in 2.9.0; earlier releases fall back cleanly to `GuiContainerManager` lists (`Tooltips.java` already handles this).

### `chisel`
- `CarvingUtils`, `ICarvingRegistry`, `ICarvingGroup`, `ICarvingVariation` are identical from `2.11.4-GTNH` (2.4.0) through `2.17.39-GTNH` (2.9.3).

### `AE2FluidCraft-Rework` (Q14)
- `com.glodblock.github.nei.object.IRecipeExtractor` is present in `1.1.42-gtnh` (2.4.0) through `1.4.120-gtnh` (2.8.4) and removed in `1.5.116-gtnh` (2.9.0+). No release needs the oracle's AE2FC stub shim.

### `guide` (`packages/static`)
- `GuideNH` arrived in 2.9.0. For 2.4.0–2.8.4, `readGuide` returns `null` (`absent`), which gate G1 already permits (`collectorMods.guide = "guidenh"`).
