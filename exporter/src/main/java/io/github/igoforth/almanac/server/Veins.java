package io.github.igoforth.almanac.server;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import net.minecraft.item.ItemStack;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Collector;

/**
 * {@code gregtech-veins} ({@code VeinRecord}): GregTech's ore generation as the ore plugin inside GT describes it
 * ({@code gtneioreplugin.util}, read by reflection): dimensions, ore veins, small ores and underground fluids.
 * Ported from the oracle's mining export. Dimensions are named by their internal name; the plugin's abbreviations
 * are translated here. A vein's {@code weight} is its pick weight among the veins of a dimension, so the chance is
 * derived by the reader and no rounded number is written.
 */
public final class Veins implements Collector {

    private static final String UTIL = "gtneioreplugin.util.";
    private static final String MATERIAL = "gregtech.api.interfaces.IOreMaterial";
    private static final String STONE = "gregtech.api.interfaces.IStoneType";
    /** The index of a role is the layer index of {@code OreVeinLayer}. */
    private static final String[] ROLES = { "primary", "secondary", "between", "sporadic" };
    private static final Pattern HEIGHTS = Pattern.compile("(-?\\d+)-(-?\\d+)\\*?");

    @Override
    public String id() {
        return "gregtech-veins";
    }

    @Override
    public Side side() {
        return Side.SERVER;
    }

    @Override
    public boolean present() {
        return load(UTIL + "GT5OreLayerHelper") != null && load(MATERIAL) != null;
    }

    @Override
    public void collect(Sink sink) throws Exception {
        Skips skipped = new Skips("ore generation entry");
        try {
            Map<?, ?> internalByAbbr = dimensions(sink);
            veins(sink, skipped);
            smallOres(sink, skipped);
            fluids(sink, skipped, internalByAbbr);
        } finally {
            skipped.note(sink);
        }
    }

    private static Map<?, ?> dimensions(Sink sink) throws Exception {
        Class<?> helper = Class.forName(UTIL + "DimensionHelper");
        for (Object d : (Collection<?>) helper.getMethod("getAllDim").invoke(null)) {
            sink.write(
                Json.obj().put("type", "dimension").put("dim", string(d, "internalName"))
                    .put("abbr", string(d, "abbr")).put("name", string(d, "trimmedName"))
                    .put("tier", string(d, "tierKey")));
        }
        return (Map<?, ?>) helper.getField("ABBR_TO_INTERNAL").get(null);
    }

    private static void veins(Sink sink, Skips skipped) throws Exception {
        Class<?> helper = Class.forName(UTIL + "GT5OreLayerHelper");
        Method byName = helper.getMethod("getOreVeinsByName");
        // NEI's plugin fills the helpers when its pages load, which a dedicated server never does.
        if (byName.invoke(null) == null) helper.getMethod("init").invoke(null);
        Method abbreviate = Class.forName(UTIL + "DimensionHelper").getMethod("getDimAbbreviatedName", String.class);
        for (Map.Entry<String, Object> entry : sorted((Map<?, ?>) byName.invoke(null)).entrySet()) {
            Json.Obj record;
            try {
                Object vein = entry.getValue();
                Map<?, ?> own = (Map<?, ?>) field(vein, "dimWorldGenHeightRange");
                int[] all = heights(field(vein, "worldGenHeightRange"));
                List<Object> dims = Json.arr();
                for (String dim : sorted((Collection<?>) field(vein, "allowedDimWithOrigNames"))) {
                    Object range = own.get(abbreviate.invoke(null, dim));
                    int[] h = range == null ? all : heights(range);
                    dims.add(range(Json.obj().put("dim", dim), h));
                }
                Object[] materials = (Object[]) field(vein, "ores");
                List<Object> ores = Json.arr();
                for (int layer = 0; layer < ROLES.length && layer < materials.length; layer++) {
                    if (materials[layer] == null) continue;
                    Json.Obj ore = Json.obj().put("role", ROLES[layer]).put("material", material(materials[layer]));
                    ItemStack stack = layerOre(vein, layer, materials[layer]);
                    if (stack != null) ore.put("ore", Forms.stack(stack));
                    ores.add(ore);
                }
                record = range(
                    Json.obj().put("type", "vein").put("vein", entry.getKey())
                        .put("name", string(vein, "getLocalizedName")).put("weight", number(vein, "randomWeight"))
                        .put("size", number(vein, "size")).put("density", number(vein, "density")),
                    all).put("ores", ores).put("dims", dims);
            } catch (Throwable t) {
                skip(skipped, t);
                continue;
            }
            sink.write(record);
        }
    }

    /** The layer's ore in the first stone it generates in, or {@code null} when GT has no block for it. */
    private static ItemStack layerOre(Object vein, int layer, Object material) throws Exception {
        List<?> stones = (List<?>) Class.forName(MATERIAL).getMethod("getValidStones").invoke(material);
        if (stones == null || stones.isEmpty()) return null;
        ItemStack stack = (ItemStack) vein.getClass().getMethod("getLayerOre", int.class, Class.forName(STONE))
            .invoke(vein, Integer.valueOf(layer), stones.get(0));
        // GT's own stand-in for an ore without a block.
        return stack == null || "minecraft:fire".equals(Forms.registryName(stack.getItem())) ? null : stack;
    }

    private static void smallOres(Sink sink, Skips skipped) throws Exception {
        Class<?> helper = Class.forName(UTIL + "GT5OreSmallHelper");
        Map<?, ?> byName = (Map<?, ?>) helper.getField("SMALL_ORES_BY_NAME").get(null);
        // init() appends to static lists, so it runs only on empty ones.
        if (byName.isEmpty()) helper.getMethod("init").invoke(null);
        Map<?, ?> drops = (Map<?, ?>) helper.getField("ORE_MAT_TO_DROPS").get(null);
        for (Map.Entry<String, Object> entry : sorted(byName).entrySet()) {
            Json.Obj record;
            try {
                Object small = entry.getValue();
                Object material = field(small, "material");
                List<Object> items = Json.arr();
                List<?> stacks = (List<?>) drops.get(material);
                if (stacks != null) for (Object stack : stacks) items.add(Forms.stack((ItemStack) stack));
                List<Object> dims = Json.arr();
                dims.addAll(sorted((Collection<?>) field(small, "allowedDimWithOrigNames")));
                record = range(
                    Json.obj().put("type", "small").put("small", entry.getKey()).put("material", material(material)),
                    heights(field(small, "worldGenHeightRange"))).put("perChunk", number(small, "amountPerChunk"))
                        .put("dims", dims).put("drops", items);
            } catch (Throwable t) {
                skip(skipped, t);
                continue;
            }
            sink.write(record);
        }
    }

    private static void fluids(Sink sink, Skips skipped, Map<?, ?> internalByAbbr) throws Exception {
        Class<?> helper = Class.forName(UTIL + "GT5UndergroundFluidHelper");
        Method all = helper.getMethod("getAllEntries");
        if (((Map<?, ?>) all.invoke(null)).isEmpty()) helper.getMethod("init").invoke(null);
        for (Map.Entry<String, Object> entry : sorted((Map<?, ?>) all.invoke(null)).entrySet()) {
            for (Object deposit : (List<?>) entry.getValue()) {
                Object dim = internalByAbbr.get(field(deposit, "dimension"));
                if (dim == null) {
                    skipped.add("a dimension the plugin does not register");
                    continue;
                }
                sink.write(
                    Json.obj().put("type", "fluid").put("fluid", entry.getKey()).put("dim", dim.toString())
                        .put("chance", number(deposit, "chance")).put("min", number(deposit, "minAmount"))
                        .put("max", number(deposit, "maxAmount")));
            }
        }
    }

    /** Parses the plugin's {@code <min>-<max>}, where a trailing {@code *} means some dimensions differ. */
    static int[] heights(Object range) {
        Matcher m = HEIGHTS.matcher(String.valueOf(range));
        if (!m.matches()) throw new Forms.Unrepresentable("an unreadable height range");
        return new int[] { Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)) };
    }

    private static Json.Obj range(Json.Obj record, int[] heights) {
        return record.put("minY", Integer.valueOf(heights[0])).put("maxY", Integer.valueOf(heights[1]));
    }

    private static String material(Object material) throws Exception {
        return String.valueOf(Class.forName(MATERIAL).getMethod("getInternalName").invoke(material));
    }

    private static Object field(Object target, String name) {
        return Reflect.get(Reflect.field(target.getClass(), name), target);
    }

    private static Integer number(Object target, String name) {
        return Integer.valueOf(((Number) field(target, name)).intValue());
    }

    private static String string(Object target, String method) throws Exception {
        return String.valueOf(target.getClass().getMethod(method).invoke(target));
    }

    private static Map<String, Object> sorted(Map<?, ?> map) {
        Map<String, Object> out = new TreeMap<String, Object>();
        for (Map.Entry<?, ?> e : map.entrySet()) out.put(String.valueOf(e.getKey()), e.getValue());
        return out;
    }

    private static List<String> sorted(Collection<?> names) {
        if (names == null) return Collections.emptyList();
        TreeSet<String> out = new TreeSet<String>();
        for (Object name : names) out.add(String.valueOf(name));
        return new ArrayList<String>(out);
    }

    private static void skip(Skips skipped, Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
        if (t instanceof Forms.Unrepresentable) skipped.add(t.getMessage());
        else skipped.threw(t);
    }

    private static Class<?> load(String name) {
        try {
            return Class.forName(name, false, Veins.class.getClassLoader());
        } catch (ClassNotFoundException | LinkageError absent) {
            return null;
        }
    }
}
