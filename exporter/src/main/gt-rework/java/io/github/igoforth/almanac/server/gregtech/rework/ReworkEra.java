package io.github.igoforth.almanac.server.gregtech.rework;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidStack;
import net.minecraftforge.oredict.OreDictionary;

import gregtech.api.GregTechAPI;
import gregtech.api.interfaces.tileentity.RecipeMapWorkable;
import gregtech.api.recipe.RecipeCategory;
import gregtech.api.recipe.RecipeMap;
import gregtech.api.recipe.RecipeMetadataKey;
import gregtech.api.recipe.metadata.IRecipeMetadataStorage;
import gregtech.api.util.GTRecipe;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Run;
import io.github.igoforth.almanac.server.gregtech.Era;

/**
 * The GT API era after the recipe-map rework: {@code gregtech.api.recipe.RecipeMap} and
 * {@code gregtech.api.util.GTRecipe}. Compiled against GT5-Unofficial 5.09.54.279, the GT of GTNH 2.9.3. The
 * release that opens this era is found in M7 by bisecting releases and recorded here.
 * <p>
 * Ported from gtnh-calc-oracle's {@code GtnhCalcOracleExporter} (gtnh-factory-flow @ e493e36, MIT, see NOTICE),
 * with these changes: no recipe ids (the builder derives keys from content); facts as recorded, so zero-size
 * stacks keep {@code n: 0} and durations are not clamped; output chances also for fluids; {@code ore} only where
 * GT itself took the list from an ore name ({@code mOreDictIds}); catalysts in GT's own NEI order; and every
 * recipe metadata entry in {@code extra} under its key's own identifier, rather than fields picked by map id.
 */
public final class ReworkEra implements Era {

    /** Multiblock controllers: GT's base class, or StructureLib's constructable interface (the bricked furnace). */
    private static final String MULTIBLOCK_BASE = "gregtech.api.metatileentity.implementations.MTEMultiBlockBase";
    private static final String CONSTRUCTABLE = "com.gtnewhorizon.structurelib.alignment.constructable.IConstructable";
    /** Its {@code isDeprecated()} builds the machine's tooltip, which is client code. */
    private static final String TOOLTIP_MULTIBLOCK = "gregtech.api.metatileentity.implementations.MTETooltipMultiBlockBase";
    /** The {@code extra} key that names a non-item {@code mSpecialItems} object's class. */
    private static final String SPECIAL_CLASS = "special_class";
    /** GT's material type; its {@code mName} is the material's identity. */
    private static final String MATERIALS = "gregtech.api.enums.Materials";
    /** GT's radiation requirement: an amount, and whether the machine must have exactly it. */
    private static final String SIEVERT = "gregtech.api.util.recipe.Sievert";

    private final Skips skippedRecipes = new Skips("recipe");
    private final Skips skippedMachines = new Skips("machine");
    private final Skips droppedAlternatives = new Skips("alternative");
    private final Skips skippedMetadata = new Skips("metadata value");
    private final Map<String, Integer> extraKeys = new TreeMap<String, Integer>();
    private final Map<String, Integer> nbtItems = new TreeMap<String, Integer>();
    /** Slots written as null, by "map side slots with reason", and the item or fluid classes behind them. */
    private final Map<String, Integer> leftOutSlots = new TreeMap<String, Integer>();
    private final Map<String, Set<String>> leftOutDetails = new TreeMap<String, Set<String>>();
    /** Non-item {@code mSpecialItems} objects, by class. */
    private final Map<String, Integer> specialObjects = new TreeMap<String, Integer>();
    private final Map<Class<?>, Boolean> deprecationInClass = new HashMap<Class<?>, Boolean>();
    private int deprecatedByBytecode;
    /** Machines whose deprecation check threw: kept as catalysts, counted in the notes. */
    private final Skips undecidedDeprecation = new Skips("deprecation check");

    /** {@code RecipeMetadataKey.identifier}: GT's own name for the key, private and without a getter. */
    private final Field identifier = Reflect.field(RecipeMetadataKey.class, "identifier");

    @Override
    public void collect(Sink sink) {
        try {
            Map<RecipeMap<?>, List<Json.Obj>> machines;
            try {
                machines = machines();
            } catch (Throwable t) {
                rethrowFatal(t);
                Run.LOG.warn("almanac: reading GT catalysts failed; maps are written without them", t);
                sink.note("wrote every map without catalysts: reading them threw " + t);
                machines = new IdentityHashMap<RecipeMap<?>, List<Json.Obj>>();
            }
            for (RecipeMap<?> map : new ArrayList<RecipeMap<?>>(RecipeMap.ALL_RECIPE_MAPS.values())) {
                try {
                    map(map, machines.get(map), sink);
                } catch (Throwable t) {
                    rethrowFatal(t);
                    Run.LOG.warn("almanac: reading GT map {} failed", map.unlocalizedName, t);
                    sink.note("stopped reading map " + map.unlocalizedName + ", which threw " + t);
                }
            }
        } finally {
            skippedRecipes.note(sink);
            skippedMachines.note(sink);
            droppedAlternatives.note(sink);
            skippedMetadata.note(sink);
            undecidedDeprecation.note(sink);
            if (!undecidedDeprecation.isEmpty()) sink.note("a machine whose deprecation check threw is kept as a catalyst");
            if (deprecatedByBytecode > 0) {
                sink.note(
                    "left out " + deprecatedByBytecode + " deprecated multiblocks, found from createTooltip calling "
                        + "addDeprecatedLine or addStructureDeprecatedLine in their class bytes; no tooltip was built");
            }
            count(sink, "extra keys from recipe metadata, with recipe counts:", extraKeys);
            count(sink, "metadata items written as <registry>@<meta>+nbt (NBT not kept), by key:", nbtItems);
            for (Map.Entry<String, Integer> entry : leftOutSlots.entrySet()) {
                Set<String> details = leftOutDetails.get(entry.getKey());
                sink.note(
                    "wrote null for " + entry.getValue() + " " + entry.getKey()
                        + (details == null ? "" : " (classes: " + String.join(", ", details) + ")"));
            }
            for (Map.Entry<String, Integer> entry : specialObjects.entrySet()) {
                String name = entry.getKey();
                sink.note(
                    "kept " + entry.getValue() + " recipes whose mSpecialItems is a " + name + ", left out of in, with "
                        + "extra." + SPECIAL_CLASS + " = " + name.substring(name.lastIndexOf('.') + 1));
            }
        }
    }

    private static void count(Sink sink, String title, Map<String, Integer> counts) {
        if (counts.isEmpty()) return;
        StringBuilder line = new StringBuilder(title);
        for (Map.Entry<String, Integer> entry : counts.entrySet()) {
            line.append(' ').append(entry.getKey()).append(" (").append(entry.getValue()).append(')');
        }
        sink.note(line.toString());
    }

    /** One map: its {@code map} record, then its recipes; a recipe that cannot be read costs only itself. */
    private void map(RecipeMap<?> map, List<Json.Obj> machines, Sink sink) {
        List<Object> catalysts = Json.arr();
        if (machines != null) catalysts.addAll(machines);
        sink.write(Json.obj().put("type", "map").put("id", map.unlocalizedName).put("machines", catalysts));
        for (GTRecipe recipe : new ArrayList<GTRecipe>(map.getAllRecipes())) {
            Json.Obj record;
            try {
                if (!recipe.mEnabled || recipe.mDuration < 0) {
                    skippedRecipes.add("mEnabled false or mDuration < 0");
                    continue;
                }
                record = recipe(map.unlocalizedName, recipe);
            } catch (Forms.Unrepresentable e) {
                skippedRecipes.add(e.getMessage());
                continue;
            } catch (Throwable t) {
                rethrowFatal(t);
                skippedRecipes.threw(t);
                continue;
            }
            sink.write(record);
        }
    }

    /** Lets a time limit or a dying JVM through the catch-all handlers that keep one bad object from costing more. */
    private static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }

    /**
     * Catalysts per map, in the order GT's NEI plugin registers them ({@code NEIGTConfig}): every
     * {@link RecipeMapWorkable} in {@code METATILEENTITIES} from index 1, deprecated ones left out, attached to each
     * map it can run, then stably sorted by descending {@code getRecipeCatalystPriority()}. One machine that cannot
     * be read costs only itself.
     */
    private Map<RecipeMap<?>, List<Json.Obj>> machines() {
        final Map<Json.Obj, Integer> priority = new IdentityHashMap<Json.Obj, Integer>();
        Map<RecipeMap<?>, List<Json.Obj>> byMap = new IdentityHashMap<RecipeMap<?>, List<Json.Obj>>();
        Object[] all = GregTechAPI.METATILEENTITIES;
        for (int i = 1; i < all.length; i++) {
            if (!(all[i] instanceof RecipeMapWorkable)) continue;
            RecipeMapWorkable workable = (RecipeMapWorkable) all[i];
            Json.Obj machine;
            Collection<RecipeMap<?>> maps;
            try {
                maps = workable.getAvailableRecipeMaps();
                if (maps == null || maps.isEmpty()) continue;
                if (deprecated(workable)) continue;
                ItemStack stack = workable.getStackForm(1L);
                if (stack == null) throw new Forms.Unrepresentable("no stack form");
                machine = Json.obj()
                    .put("stack", Forms.stack(stack))
                    .put("multiblock", Boolean.valueOf(isMultiblock(all[i].getClass())));
                priority.put(machine, Integer.valueOf(workable.getRecipeCatalystPriority()));
            } catch (Forms.Unrepresentable e) {
                skippedMachines.add(e.getMessage());
                continue;
            } catch (Throwable t) {
                rethrowFatal(t);
                skippedMachines.threw(t);
                continue;
            }
            for (RecipeMap<?> map : maps) {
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

    /**
     * Whether GT's NEI plugin leaves this machine out as deprecated, decided without client code. A tooltip
     * multiblock's {@code isDeprecated()} builds its tooltip, which reaches {@code net.minecraft.client.Minecraft} on
     * a dedicated server (markdown tooltips), so for those the flag is read from bytecode instead: it is set only by
     * {@code MultiblockTooltipBuilder.addDeprecatedLine} (also called by {@code addStructureDeprecatedLine}) inside
     * {@code createTooltip()}, and a class in the machine's hierarchy that names either method is deprecated. In
     * GT 5.09.54.279 every such call is unconditional except {@code MTEDroneCentre}'s, which has no recipe map and so
     * is never a catalyst. Other machines answer {@code isDeprecated()} from a field or the interface default.
     */
    private boolean deprecated(RecipeMapWorkable workable) {
        try {
            if (!Reflect.isA(workable.getClass(), TOOLTIP_MULTIBLOCK)) return workable.isDeprecated();
            for (Class<?> c = workable.getClass(); c != null && !c.getName().equals(TOOLTIP_MULTIBLOCK);
                c = c.getSuperclass()) {
                if (namesDeprecation(c)) {
                    deprecatedByBytecode++;
                    return true;
                }
            }
            return false;
        } catch (Throwable t) {
            rethrowFatal(t);
            undecidedDeprecation.threw(t);
            return false;
        }
    }

    /** Whether the class file of {@code type} names {@code addDeprecatedLine} or {@code addStructureDeprecatedLine}. */
    private boolean namesDeprecation(Class<?> type) {
        Boolean known = deprecationInClass.get(type);
        if (known != null) return known.booleanValue();
        ClassLoader loader = type.getClassLoader();
        InputStream in = loader == null ? null : loader.getResourceAsStream(type.getName().replace('.', '/') + ".class");
        if (in == null) throw new IllegalStateException("no class file for " + type.getName());
        String bytes;
        try {
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[1 << 14];
                for (int n; (n = in.read(buffer)) > 0;) out.write(buffer, 0, n);
                bytes = new String(out.toByteArray(), StandardCharsets.ISO_8859_1);
            } finally {
                in.close();
            }
        } catch (IOException e) {
            throw new IllegalStateException("reading the class file of " + type.getName(), e);
        }
        boolean names = bytes.contains("addDeprecatedLine") || bytes.contains("addStructureDeprecatedLine");
        deprecationInClass.put(type, Boolean.valueOf(names));
        return names;
    }

    private static boolean isMultiblock(Class<?> type) {
        return Reflect.isA(type, MULTIBLOCK_BASE) || Reflect.isA(type, CONSTRUCTABLE);
    }

    private Json.Obj recipe(String map, GTRecipe recipe) {
        List<Object> in = Json.arr();
        ItemStack[][] alternatives = null;
        int[] oreIds = null;
        if (recipe instanceof GTRecipe.GTRecipe_WithAlt) {
            alternatives = ((GTRecipe.GTRecipe_WithAlt) recipe).mOreDictAlt;
            oreIds = ((GTRecipe.GTRecipe_WithAlt) recipe).mOreDictIds;
        }
        ItemStack[] items = recipe.mInputs;
        if (items != null) {
            for (int i = 0; i < items.length; i++) {
                try {
                    in.add(chance(itemInput(items[i], at(alternatives, i), at(oreIds, i, -1)), recipe.mInputChances, i));
                } catch (Forms.Unrepresentable e) {
                    in.add(leftOut(map, "input", e, items[i]));
                }
            }
        }
        FluidStack[] fluids = recipe.mFluidInputs;
        if (fluids != null) {
            for (int i = 0; i < fluids.length; i++) {
                try {
                    in.add(chance(fluidInput(fluids[i], at(recipe.mAltFluidInputs, i)), recipe.mFluidInputChances, i));
                } catch (Forms.Unrepresentable e) {
                    in.add(leftOut(map, "input", e, fluids[i]));
                }
            }
        }
        String specialClass = special(map, recipe.mSpecialItems, in);

        List<Object> out = Json.arr();
        if (recipe.mOutputs != null) {
            for (int i = 0; i < recipe.mOutputs.length; i++) {
                ItemStack stack = recipe.mOutputs[i];
                try {
                    out.add(chance(stack == null ? null : Forms.slot(Forms.stack(stack)), recipe.mOutputChances, i));
                } catch (Forms.Unrepresentable e) {
                    out.add(leftOut(map, "output", e, stack));
                }
            }
        }
        if (recipe.mFluidOutputs != null) {
            for (int i = 0; i < recipe.mFluidOutputs.length; i++) {
                FluidStack stack = recipe.mFluidOutputs[i];
                try {
                    out.add(chance(stack == null ? null : Forms.slot(Forms.fluid(stack)), recipe.mFluidOutputChances, i));
                } catch (Forms.Unrepresentable e) {
                    out.add(leftOut(map, "output", e, stack));
                }
            }
        }

        Json.Obj record = Json.obj()
            .put("type", "recipe")
            .put("map", map)
            .put("in", in)
            .put("out", out)
            .put("eut", Long.valueOf(recipe.mEUt))
            .put("ticks", Integer.valueOf(recipe.mDuration))
            .put("special", Integer.valueOf(recipe.mSpecialValue))
            .put("fake", Boolean.valueOf(recipe.mFakeRecipe))
            .put("hidden", Boolean.valueOf(recipe.mHidden));
        RecipeCategory category = recipe.getRecipeCategory();
        if (category != null) record.put("category", category.unlocalizedName);
        Json.Obj extra = extra(recipe.getMetadataStorage(), specialClass);
        if (extra != null) record.put("extra", extra);
        return record;
    }

    /**
     * A slot the contract cannot hold, written as {@code null} like an empty position so the recipe and the slots
     * after it survive. Counted by map, side and reason, with the item classes involved, for the notes.
     */
    private Json.Obj leftOut(String map, String side, Forms.Unrepresentable reason, Object source) {
        String key = map + " " + side + " slots with " + reason.getMessage();
        Integer n = leftOutSlots.get(key);
        leftOutSlots.put(key, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
        String detail = null;
        if (source instanceof ItemStack) {
            Item item = ((ItemStack) source).getItem();
            detail = item == null ? "no item" : item.getClass().getName();
        } else if (source instanceof FluidStack) {
            Fluid fluid = ((FluidStack) source).getFluid();
            detail = fluid == null ? "no fluid" : fluid.getClass().getName();
        }
        if (detail != null) {
            Set<String> details = leftOutDetails.get(key);
            if (details == null) leftOutDetails.put(key, details = new TreeSet<String>());
            if (details.size() < 8) details.add(detail);
        }
        return null;
    }

    /**
     * Every metadata entry of the recipe, keyed by the metadata key's identifier as GT spells it, plus
     * {@code special_class} when {@code mSpecialItems} held a non-item object, in sorted order; {@code null} when
     * there is none to write. Cleanroom, low gravity, coil heat, fusion threshold and the rest are recipe identity,
     * so recipes that differ in them stay apart. A radiation requirement is its sieverts, with
     * {@code <identifier>.exact} beside it when the machine must have exactly that much. A value the contract cannot
     * hold (an array, another GT data object) is left out and counted by key; so is a second key with an identifier
     * already used.
     */
    private Json.Obj extra(IRecipeMetadataStorage storage, String specialClass) {
        TreeMap<String, Object> values = new TreeMap<String, Object>();
        if (storage != null) {
            for (Map.Entry<RecipeMetadataKey<?>, Object> entry : storage.getEntries()) {
                String key = (String) Reflect.get(identifier, entry.getKey());
                Object raw = entry.getValue();
                boolean radiation = raw != null && Reflect.isA(raw.getClass(), SIEVERT);
                Object value = raw != null && Reflect.isA(raw.getClass(), MATERIALS) ? materialName(raw)
                    : radiation ? Integer.valueOf(Reflect.getInt(Reflect.field(raw.getClass(), "sievert"), raw))
                        : Forms.extraValue(raw);
                if (raw instanceof ItemStack && value != null && Forms.hasNbt((ItemStack) raw)) {
                    Integer n = nbtItems.get(key);
                    nbtItems.put(key, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
                }
                if (value == null) {
                    skippedMetadata.add("key " + key + " of type " + (raw == null ? "null" : raw.getClass().getName()));
                } else if (values.containsKey(key)) {
                    skippedMetadata.add("key " + key + " declared twice");
                } else {
                    values.put(key, value);
                    if (radiation && Boolean.TRUE.equals(Reflect.get(Reflect.field(raw.getClass(), "isExact"), raw))) {
                        values.put(key + ".exact", Boolean.TRUE);
                    }
                }
            }
        }
        if (specialClass != null) {
            if (values.containsKey(SPECIAL_CLASS)) skippedMetadata.add("key " + SPECIAL_CLASS + " declared twice");
            else values.put(SPECIAL_CLASS, specialClass);
        }
        if (values.isEmpty()) return null;
        Json.Obj extra = Json.obj();
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            extra.put(entry.getKey(), entry.getValue());
            Integer n = extraKeys.get(entry.getKey());
            extraKeys.put(entry.getKey(), Integer.valueOf(n == null ? 1 : n.intValue() + 1));
        }
        return extra;
    }

    /** A GT material's {@code mName}, read by field name; {@code null} when it has none. */
    private static String materialName(Object material) {
        Object name = Reflect.get(Reflect.field(material.getClass(), "mName"), material);
        return name instanceof String ? (String) name : null;
    }

    /**
     * An item input: an alternative list when GT took the slot from an ore name ({@code mOreDictIds}) or offers
     * more than one item for it ({@code mOreDictAlt}), otherwise the stack itself.
     */
    private Json.Obj itemInput(ItemStack stack, ItemStack[] alternatives, int oreId) {
        String ore = oreId >= 0 ? oreName(oreId) : null;
        List<Object> members = Json.arr();
        if (alternatives != null) {
            for (ItemStack member : alternatives) {
                if (member == null) continue;
                try {
                    members.add(Forms.stack(member));
                } catch (Forms.Unrepresentable e) {
                    droppedAlternatives.add(e.getMessage());
                }
            }
        }
        if ((ore != null && !members.isEmpty()) || members.size() > 1) {
            int count = stack != null ? stack.stackSize : firstSize(alternatives);
            return Forms.slot(Forms.alternatives(members, ore, count));
        }
        return stack == null ? null : Forms.slot(Forms.stack(stack));
    }

    /** A fluid input: an alternative list when {@code mAltFluidInputs} offers more than one fluid, else the fluid. */
    private Json.Obj fluidInput(FluidStack stack, FluidStack[] alternatives) {
        if (stack == null) return null;
        List<Object> members = Json.arr();
        if (alternatives != null) {
            for (FluidStack member : alternatives) {
                if (member == null) continue;
                try {
                    members.add(Forms.fluid(member));
                } catch (Forms.Unrepresentable e) {
                    droppedAlternatives.add(e.getMessage());
                }
            }
        }
        if (members.size() > 1) return Forms.slot(Forms.alternatives(members, null, stack.amount));
        return Forms.slot(Forms.fluid(stack));
    }

    /**
     * {@code mSpecialItems}. Items in it (one stack, or an array of stacks) are present in the machine and never
     * used up, so they go into {@code in} with {@code consumed: false}. Any other object (GT keeps NEI display data
     * there: cutting info, Eye of Harmony recipes, void-miner weights) is not an input: it stays out of {@code in},
     * is counted by class, and its name is returned for {@code extra.special_class}, so recipes that differ only in
     * the kind of special object stay apart. The object itself is not serialized.
     */
    private String special(String map, Object special, List<Object> in) {
        if (special == null) return null;
        if (special instanceof ItemStack) {
            in.add(keptSlot(map, (ItemStack) special));
            return null;
        }
        if (special instanceof Object[] && onlyItems((Object[]) special)) {
            for (Object entry : (Object[]) special) in.add(entry == null ? null : keptSlot(map, (ItemStack) entry));
            return null;
        }
        String name = special.getClass().getName();
        Integer n = specialObjects.get(name);
        specialObjects.put(name, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
        return name.substring(name.lastIndexOf('.') + 1);
    }

    private Json.Obj keptSlot(String map, ItemStack stack) {
        try {
            return Forms.kept(Forms.slot(Forms.stack(stack)));
        } catch (Forms.Unrepresentable e) {
            return leftOut(map, "input", e, stack);
        }
    }

    private static boolean onlyItems(Object[] entries) {
        for (Object entry : entries) {
            if (entry != null && !(entry instanceof ItemStack)) return false;
        }
        return true;
    }

    private static Json.Obj chance(Json.Obj slot, int[] chances, int i) {
        if (slot == null || chances == null || i >= chances.length) return slot;
        return Forms.chance(slot, chances[i]);
    }

    /** The registered ore name of an ore id, or {@code null} for an id the dictionary does not know. */
    private static String oreName(int id) {
        String name = OreDictionary.getOreName(id);
        return "Unknown".equals(name) && !OreDictionary.doesOreNameExist(name) ? null : name;
    }

    private static int firstSize(ItemStack[] stacks) {
        for (ItemStack stack : stacks) {
            if (stack != null) return stack.stackSize;
        }
        return 0;
    }

    private static <T> T at(T[] array, int i) {
        return array != null && i < array.length ? array[i] : null;
    }

    private static int at(int[] array, int i, int absent) {
        return array != null && i < array.length ? array[i] : absent;
    }
}
