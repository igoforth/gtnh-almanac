package io.github.igoforth.almanac.server.gregtech;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;

import net.minecraft.item.ItemStack;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Run;

/**
 * GregTech's pre-{@code RecipeMap} era: GTNH 2.4.0–2.4.1 (GT5-Unofficial 5.09.43.192–5.09.44.25, checked 2026-12-21).
 * Maps live in {@code GT_Recipe.GT_Recipe_Map.sMappings} ({@code mUnlocalizedName}, {@code mRecipeList}); recipes
 * carry output-only {@code mChances} and no {@code IRecipeMetadataStorage}; catalysts come from
 * {@code GregTech_API.METATILEENTITIES} through {@code GT_MetaTileEntity_BasicMachine.getRecipeList()},
 * {@code GT_MetaTileEntity_BasicGenerator.getRecipes()}, and {@code GT_MetaTileEntity_MultiBlockBase.getRecipeMap()}.
 */
public final class LegacyEra implements Era {

    private static final String MULTIBLOCK = "gregtech.api.metatileentity.implementations.GT_MetaTileEntity_MultiBlockBase";
    private static final String TOOLTIP_MULTIBLOCK = "gregtech.api.metatileentity.implementations.GT_MetaTileEntity_TooltipMultiBlockBase";
    private static final String BASIC_MACHINE = "gregtech.api.metatileentity.implementations.GT_MetaTileEntity_BasicMachine";
    private static final String BASIC_GENERATOR = "gregtech.api.metatileentity.implementations.GT_MetaTileEntity_BasicGenerator";

    @Override
    public void collect(Sink sink) {
        GtRecords records;
        Field sMappings;
        Field mUnlocalizedName;
        Field mRecipeList;
        try {
            Class<?> recipeType = Class.forName("gregtech.api.util.GT_Recipe");
            Class<?> altType = Class.forName("gregtech.api.util.GT_Recipe$GT_Recipe_WithAlt");
            Class<?> mapClass = Class.forName("gregtech.api.util.GT_Recipe$GT_Recipe_Map");
            records = new GtRecords(recipeType, altType, TOOLTIP_MULTIBLOCK, false);
            sMappings = Reflect.field(mapClass, "sMappings");
            mUnlocalizedName = Reflect.field(mapClass, "mUnlocalizedName");
            mRecipeList = Reflect.field(mapClass, "mRecipeList");
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("could not bind legacy GT API (GT_Recipe_Map)", e);
        }
        try {
            Map<Object, List<Json.Obj>> machines;
            try {
                machines = machines(records);
            } catch (Throwable t) {
                GtRecords.rethrowFatal(t);
                Run.LOG.warn("almanac: reading GT catalysts failed; maps are written without them", t);
                sink.note("wrote every map without catalysts: reading them threw " + t);
                machines = new IdentityHashMap<Object, List<Json.Obj>>();
            }
            Collection<?> maps = (Collection<?>) Reflect.get(sMappings, null);
            for (Object map : new ArrayList<Object>(maps)) {
                String mapId = String.valueOf(Reflect.get(mUnlocalizedName, map));
                try {
                    List<Object> catalysts = Json.arr();
                    List<Json.Obj> list = machines.get(map);
                    if (list != null) catalysts.addAll(list);
                    sink.write(Json.obj().put("type", "map").put("id", mapId).put("machines", catalysts));
                    Collection<?> recipes = (Collection<?>) Reflect.get(mRecipeList, map);
                    if (recipes == null) continue;
                    for (Object recipe : new ArrayList<Object>(recipes)) {
                        Json.Obj record;
                        try {
                            record = records.recipe(mapId, recipe);
                        } catch (Forms.Unrepresentable e) {
                            records.skippedRecipes.add(e.getMessage());
                            continue;
                        } catch (Throwable t) {
                            GtRecords.rethrowFatal(t);
                            records.skippedRecipes.threw(t);
                            continue;
                        }
                        if (record != null) sink.write(record);
                    }
                } catch (Throwable t) {
                    GtRecords.rethrowFatal(t);
                    Run.LOG.warn("almanac: reading GT map {} failed", mapId, t);
                    sink.note("stopped reading map " + mapId + ", which threw " + t);
                }
            }
        } finally {
            records.writeNotes(sink);
        }
    }

    private Map<Object, List<Json.Obj>> machines(GtRecords records) throws Exception {
        Class<?> api = Class.forName("gregtech.api.GregTech_API");
        Object[] all = (Object[]) Reflect.get(Reflect.field(api, "METATILEENTITIES"), null);
        Class<?> imte = Class.forName("gregtech.api.interfaces.metatileentity.IMetaTileEntity");
        Method getStackForm = Reflect.method(imte, new Class<?>[] { long.class }, "getStackForm");

        Class<?> basicMachine = Class.forName(BASIC_MACHINE);
        Method getRecipeList = Reflect.method(basicMachine, new Class<?>[0], "getRecipeList");
        Class<?> basicGen = Class.forName(BASIC_GENERATOR);
        Method getRecipes = Reflect.method(basicGen, new Class<?>[0], "getRecipes");
        Class<?> multiBlock = Class.forName(MULTIBLOCK);
        Method getRecipeMap = Reflect.method(multiBlock, new Class<?>[0], "getRecipeMap");

        Map<Object, List<Json.Obj>> byMap = new IdentityHashMap<Object, List<Json.Obj>>();
        for (int i = 1; i < all.length; i++) {
            Object entry = all[i];
            if (entry == null || !imte.isInstance(entry)) continue;
            Object map;
            Json.Obj machine;
            try {
                if (multiBlock.isInstance(entry)) {
                    map = getRecipeMap.invoke(entry);
                } else if (basicMachine.isInstance(entry)) {
                    map = getRecipeList.invoke(entry);
                } else if (basicGen.isInstance(entry)) {
                    map = getRecipes.invoke(entry);
                } else {
                    continue;
                }
                if (map == null) continue;
                if (records.deprecatedTooltipMultiblock(entry.getClass())) continue;
                ItemStack stack = (ItemStack) getStackForm.invoke(entry, Long.valueOf(1L));
                if (stack == null) throw new Forms.Unrepresentable("no stack form");
                boolean multi = multiBlock.isInstance(entry)
                    || Reflect.isA(entry.getClass(), GtRecords.CONSTRUCTABLE);
                machine = Json.obj().put("stack", Forms.stack(stack)).put("multiblock", Boolean.valueOf(multi));
            } catch (Forms.Unrepresentable e) {
                records.skippedMachines.add(e.getMessage());
                continue;
            } catch (Throwable t) {
                GtRecords.rethrowFatal(t);
                records.skippedMachines.threw(t);
                continue;
            }
            List<Json.Obj> list = byMap.get(map);
            if (list == null) byMap.put(map, list = new ArrayList<Json.Obj>());
            if (!list.contains(machine)) list.add(machine);
        }
        return byMap;
    }
}
