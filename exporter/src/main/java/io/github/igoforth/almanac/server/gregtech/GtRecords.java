package io.github.igoforth.almanac.server.gregtech;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidStack;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;

/**
 * Shared recipe, slot, metadata, deprecation and note helpers for the pre-rework GregTech API eras
 * ({@link ClassicEra} for 2.5.0–2.8.4 and {@link LegacyEra} for 2.4.0–2.4.1). Mirrors {@code ReworkEra}'s output
 * format and diagnostics exactly.
 */
final class GtRecords {

    static final String CONSTRUCTABLE = "com.gtnewhorizon.structurelib.alignment.constructable.IConstructable";
    private static final String SPECIAL_CLASS = "special_class";
    private static final String MATERIALS = "gregtech.api.enums.Materials";

    final Skips skippedRecipes = new Skips("recipe");
    final Skips skippedMachines = new Skips("machine");
    final Skips droppedAlternatives = new Skips("alternative");
    final Skips skippedMetadata = new Skips("metadata value");
    final Skips undecidedDeprecation = new Skips("deprecation check");
    private final Map<String, Integer> extraKeys = new TreeMap<String, Integer>();
    private final Map<String, Integer> nbtItems = new TreeMap<String, Integer>();
    private final Map<String, Integer> leftOutSlots = new TreeMap<String, Integer>();
    private final Map<String, Set<String>> leftOutDetails = new TreeMap<String, Set<String>>();
    private final Map<String, Integer> specialObjects = new TreeMap<String, Integer>();
    private final Map<Class<?>, Boolean> deprecationInClass = new HashMap<Class<?>, Boolean>();
    private int deprecatedByBytecode;

    private final Field mInputs;
    private final Field mOutputs;
    private final Field mFluidInputs;
    private final Field mFluidOutputs;
    private final Field mChances;
    private final Field mSpecialItems;
    private final Field mDuration;
    private final Field mEUt;
    private final Field mSpecialValue;
    private final Field mEnabled;
    private final Field mHidden;
    private final Field mFakeRecipe;
    private final Class<?> withAltClass;
    private final Field mOreDictAlt;
    private final Method getMetadataStorage;
    private final Method getEntries;
    private final Field identifier;
    private final String tooltipMultiblock;

    GtRecords(Class<?> recipeClass, Class<?> withAltClass, String tooltipMultiblock, boolean hasMetadata)
        throws ReflectiveOperationException {
        this.mInputs = Reflect.field(recipeClass, "mInputs");
        this.mOutputs = Reflect.field(recipeClass, "mOutputs");
        this.mFluidInputs = Reflect.field(recipeClass, "mFluidInputs");
        this.mFluidOutputs = Reflect.field(recipeClass, "mFluidOutputs");
        this.mChances = Reflect.field(recipeClass, "mChances");
        this.mSpecialItems = Reflect.field(recipeClass, "mSpecialItems");
        this.mDuration = Reflect.field(recipeClass, "mDuration");
        this.mEUt = Reflect.field(recipeClass, "mEUt");
        this.mSpecialValue = Reflect.field(recipeClass, "mSpecialValue");
        this.mEnabled = Reflect.field(recipeClass, "mEnabled");
        this.mHidden = Reflect.field(recipeClass, "mHidden");
        this.mFakeRecipe = Reflect.field(recipeClass, "mFakeRecipe");
        this.withAltClass = withAltClass;
        this.mOreDictAlt = withAltClass == null ? null : Reflect.field(withAltClass, "mOreDictAlt");
        this.tooltipMultiblock = tooltipMultiblock;
        if (hasMetadata) {
            this.getMetadataStorage = Reflect.method(recipeClass, new Class<?>[0], "getMetadataStorage");
            Class<?> storage = Class.forName("gregtech.api.recipe.metadata.IRecipeMetadataStorage");
            this.getEntries = Reflect.method(storage, new Class<?>[0], "getEntries");
            Class<?> keyClass = Class.forName("gregtech.api.recipe.RecipeMetadataKey");
            this.identifier = Reflect.field(keyClass, "identifier");
        } else {
            this.getMetadataStorage = null;
            this.getEntries = null;
            this.identifier = null;
        }
    }

    /** Writes a single recipe record, or {@code null} when disabled or negative-duration. */
    Json.Obj recipe(String map, Object recipe) throws Exception {
        boolean enabled = ((Boolean) Reflect.get(mEnabled, recipe)).booleanValue();
        int duration = Reflect.getInt(mDuration, recipe);
        if (!enabled || duration < 0) {
            skippedRecipes.add("mEnabled false or mDuration < 0");
            return null;
        }
        ItemStack[][] alternatives = withAltClass != null && withAltClass.isInstance(recipe)
            ? (ItemStack[][]) Reflect.get(mOreDictAlt, recipe)
            : null;

        List<Object> in = Json.arr();
        ItemStack[] items = (ItemStack[]) Reflect.get(mInputs, recipe);
        if (items != null) {
            for (int i = 0; i < items.length; i++) {
                try {
                    in.add(itemInput(items[i], at(alternatives, i)));
                } catch (Forms.Unrepresentable e) {
                    in.add(leftOut(map, "input", e, items[i]));
                }
            }
        }
        FluidStack[] fluids = (FluidStack[]) Reflect.get(mFluidInputs, recipe);
        if (fluids != null) {
            for (int i = 0; i < fluids.length; i++) {
                try {
                    in.add(fluids[i] == null ? null : Forms.slot(Forms.fluid(fluids[i])));
                } catch (Forms.Unrepresentable e) {
                    in.add(leftOut(map, "input", e, fluids[i]));
                }
            }
        }
        String specialClass = special(map, Reflect.get(mSpecialItems, recipe), in);

        int[] chances = (int[]) Reflect.get(mChances, recipe);
        List<Object> out = Json.arr();
        ItemStack[] outputs = (ItemStack[]) Reflect.get(mOutputs, recipe);
        if (outputs != null) {
            for (int i = 0; i < outputs.length; i++) {
                ItemStack stack = outputs[i];
                try {
                    out.add(chance(stack == null ? null : Forms.slot(Forms.stack(stack)), chances, i));
                } catch (Forms.Unrepresentable e) {
                    out.add(leftOut(map, "output", e, stack));
                }
            }
        }
        FluidStack[] fluidOutputs = (FluidStack[]) Reflect.get(mFluidOutputs, recipe);
        if (fluidOutputs != null) {
            for (int i = 0; i < fluidOutputs.length; i++) {
                FluidStack stack = fluidOutputs[i];
                try {
                    out.add(stack == null ? null : Forms.slot(Forms.fluid(stack)));
                } catch (Forms.Unrepresentable e) {
                    out.add(leftOut(map, "output", e, stack));
                }
            }
        }

        long eut = ((Number) Reflect.get(mEUt, recipe)).longValue();
        int special = Reflect.getInt(mSpecialValue, recipe);
        boolean fake = ((Boolean) Reflect.get(mFakeRecipe, recipe)).booleanValue();
        boolean hidden = ((Boolean) Reflect.get(mHidden, recipe)).booleanValue();

        Json.Obj record = Json.obj()
            .put("type", "recipe")
            .put("map", map)
            .put("in", in)
            .put("out", out)
            .put("eut", Long.valueOf(eut))
            .put("ticks", Integer.valueOf(duration))
            .put("special", Integer.valueOf(special))
            .put("fake", Boolean.valueOf(fake))
            .put("hidden", Boolean.valueOf(hidden));
        Object storage = getMetadataStorage == null ? null : getMetadataStorage.invoke(recipe);
        Json.Obj extra = extra(storage, specialClass);
        if (extra != null) record.put("extra", extra);
        return record;
    }

    /** Bytecode deprecation check for tooltip multiblocks without invoking client tooltip builders. */
    boolean deprecatedTooltipMultiblock(Class<?> type) {
        try {
            if (!Reflect.isA(type, tooltipMultiblock)) return false;
            for (Class<?> c = type; c != null && !c.getName().equals(tooltipMultiblock); c = c.getSuperclass()) {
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

    void writeNotes(Sink sink) {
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

    static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }

    private static void count(Sink sink, String title, Map<String, Integer> counts) {
        if (counts.isEmpty()) return;
        StringBuilder line = new StringBuilder(title);
        for (Map.Entry<String, Integer> entry : counts.entrySet()) {
            line.append(' ').append(entry.getKey()).append(" (").append(entry.getValue()).append(')');
        }
        sink.note(line.toString());
    }

    private Json.Obj itemInput(ItemStack stack, ItemStack[] alternatives) {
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
        if (members.size() > 1) {
            int count = stack != null ? stack.stackSize : firstSize(alternatives);
            return Forms.slot(Forms.alternatives(members, null, count));
        }
        return stack == null ? null : Forms.slot(Forms.stack(stack));
    }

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

    @SuppressWarnings("unchecked")
    private Json.Obj extra(Object storage, String specialClass) throws Exception {
        TreeMap<String, Object> values = new TreeMap<String, Object>();
        if (storage != null && getEntries != null && identifier != null) {
            Set<Map.Entry<?, Object>> entries = (Set<Map.Entry<?, Object>>) getEntries.invoke(storage);
            for (Map.Entry<?, Object> entry : entries) {
                String key = (String) Reflect.get(identifier, entry.getKey());
                Object raw = entry.getValue();
                Object value = raw != null && Reflect.isA(raw.getClass(), MATERIALS) ? materialName(raw)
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

    private static String materialName(Object material) {
        Object name = Reflect.get(Reflect.field(material.getClass(), "mName"), material);
        return name instanceof String ? (String) name : null;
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

    private static int firstSize(ItemStack[] stacks) {
        for (ItemStack stack : stacks) {
            if (stack != null) return stack.stackSize;
        }
        return 0;
    }

    private static <T> T at(T[] array, int i) {
        return array != null && i < array.length ? array[i] : null;
    }
}
