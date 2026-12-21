package io.github.igoforth.almanac.server.gregtech;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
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
 * GregTech {@code RecipeMap} eras before 2.9.0's chance/fluid-alt rework (checked 2026-12-21):
 * <ul>
 * <li><b>post-rename</b> (2.7.0–2.8.4, GT 5.09.50.103–5.09.51.482): {@code GTRecipe}, {@code GregTechAPI},
 * {@code MTEMultiBlockBase}, {@code MTETooltipMultiBlockBase};</li>
 * <li><b>pre-rename</b> (2.5.0–2.6.1, GT 5.09.44.107–5.09.45.168): {@code GT_Recipe}, {@code GregTech_API},
 * {@code GT_MetaTileEntity_MultiBlockBase}, {@code GT_MetaTileEntity_TooltipMultiBlockBase}.</li>
 * </ul>
 * Both eras have {@code RecipeMap.ALL_RECIPE_MAPS}, {@code RecipeMapWorkable} (without {@code isDeprecated()}),
 * {@code IRecipeMetadataStorage}, and output-only {@code mChances}.
 */
public final class ClassicEra implements Era {

    private final String apiClass;
    private final String recipeClass;
    private final String withAltClass;
    private final String multiblockBase;
    private final String tooltipMultiblock;

    private ClassicEra(String apiClass, String recipeClass, String withAltClass, String multiblockBase,
        String tooltipMultiblock) {
        this.apiClass = apiClass;
        this.recipeClass = recipeClass;
        this.withAltClass = withAltClass;
        this.multiblockBase = multiblockBase;
        this.tooltipMultiblock = tooltipMultiblock;
    }

    /** GTNH 2.7.0–2.8.4 (GT5-Unofficial 5.09.50.103–5.09.51.482). */
    public static ClassicEra postRename() {
        return new ClassicEra(
            "gregtech.api.GregTechAPI",
            "gregtech.api.util.GTRecipe",
            "gregtech.api.util.GTRecipe$GTRecipe_WithAlt",
            "gregtech.api.metatileentity.implementations.MTEMultiBlockBase",
            "gregtech.api.metatileentity.implementations.MTETooltipMultiBlockBase");
    }

    /** GTNH 2.5.0–2.6.1 (GT5-Unofficial 5.09.44.107–5.09.45.168). */
    public static ClassicEra preRename() {
        return new ClassicEra(
            "gregtech.api.GregTech_API",
            "gregtech.api.util.GT_Recipe",
            "gregtech.api.util.GT_Recipe$GT_Recipe_WithAlt",
            "gregtech.api.metatileentity.implementations.GT_MetaTileEntity_MultiBlockBase",
            "gregtech.api.metatileentity.implementations.GT_MetaTileEntity_TooltipMultiBlockBase");
    }

    @Override
    @SuppressWarnings("unchecked")
    public void collect(Sink sink) {
        GtRecords records;
        Class<?> mapClass;
        Field allMapsField;
        Field unlocalizedName;
        Method getAllRecipes;
        try {
            Class<?> recipeType = Class.forName(recipeClass);
            Class<?> altType = Class.forName(withAltClass);
            records = new GtRecords(recipeType, altType, tooltipMultiblock, true);
            mapClass = Class.forName("gregtech.api.recipe.RecipeMap");
            allMapsField = Reflect.field(mapClass, "ALL_RECIPE_MAPS");
            unlocalizedName = Reflect.field(mapClass, "unlocalizedName");
            getAllRecipes = Reflect.method(mapClass, new Class<?>[0], "getAllRecipes");
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("could not bind classic GT API (" + recipeClass + ")", e);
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
            Map<?, ?> allMaps = (Map<?, ?>) Reflect.get(allMapsField, null);
            for (Object map : new ArrayList<Object>(allMaps.values())) {
                String mapId = String.valueOf(Reflect.get(unlocalizedName, map));
                try {
                    List<Object> catalysts = Json.arr();
                    List<Json.Obj> list = machines.get(map);
                    if (list != null) catalysts.addAll(list);
                    sink.write(Json.obj().put("type", "map").put("id", mapId).put("machines", catalysts));
                    Collection<?> recipes = (Collection<?>) getAllRecipes.invoke(map);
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

    @SuppressWarnings("unchecked")
    private Map<Object, List<Json.Obj>> machines(GtRecords records) throws Exception {
        Class<?> api = Class.forName(apiClass);
        Object[] all = (Object[]) Reflect.get(Reflect.field(api, "METATILEENTITIES"), null);
        Class<?> workable = Class.forName("gregtech.api.interfaces.tileentity.RecipeMapWorkable");
        Method getMaps = Reflect.method(workable, new Class<?>[0], "getAvailableRecipeMaps");
        Method getStackForm = Reflect.method(workable, new Class<?>[] { long.class }, "getStackForm");
        Method getPriority = Reflect.method(workable, new Class<?>[0], "getRecipeCatalystPriority");

        final Map<Json.Obj, Integer> priority = new IdentityHashMap<Json.Obj, Integer>();
        Map<Object, List<Json.Obj>> byMap = new IdentityHashMap<Object, List<Json.Obj>>();
        for (int i = 1; i < all.length; i++) {
            Object entry = all[i];
            if (!workable.isInstance(entry)) continue;
            Json.Obj machine;
            Collection<?> maps;
            try {
                maps = (Collection<?>) getMaps.invoke(entry);
                if (maps == null || maps.isEmpty()) continue;
                if (records.deprecatedTooltipMultiblock(entry.getClass())) continue;
                ItemStack stack = (ItemStack) getStackForm.invoke(entry, Long.valueOf(1L));
                if (stack == null) throw new Forms.Unrepresentable("no stack form");
                boolean multi = Reflect.isA(entry.getClass(), multiblockBase)
                    || Reflect.isA(entry.getClass(), GtRecords.CONSTRUCTABLE);
                machine = Json.obj().put("stack", Forms.stack(stack)).put("multiblock", Boolean.valueOf(multi));
                priority.put(machine, (Integer) getPriority.invoke(entry));
            } catch (Forms.Unrepresentable e) {
                records.skippedMachines.add(e.getMessage());
                continue;
            } catch (Throwable t) {
                GtRecords.rethrowFatal(t);
                records.skippedMachines.threw(t);
                continue;
            }
            for (Object map : maps) {
                if (map == null) continue;
                List<Json.Obj> list = byMap.get(map);
                if (list == null) byMap.put(map, list = new ArrayList<Json.Obj>());
                if (!list.contains(machine)) list.add(machine);
            }
        }
        Comparator<Json.Obj> byPriority = new Comparator<Json.Obj>() {

            @Override
            public int compare(Json.Obj a, Json.Obj b) {
                return Integer.compare(priority.get(b).intValue(), priority.get(a).intValue());
            }
        };
        for (List<Json.Obj> list : byMap.values()) Collections.sort(list, byPriority);
        return byMap;
    }
}
