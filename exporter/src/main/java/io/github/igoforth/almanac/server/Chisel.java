package io.github.igoforth.almanac.server;

import java.lang.reflect.Method;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import net.minecraft.block.Block;
import net.minecraft.item.Item;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * {@code chisel} ({@code ChiselRecord}): Chisel's carving groups, read from its API by reflection
 * ({@code CarvingUtils.getChiselRegistry()}), ported from alu's {@code CarvingExport}. Members are written in their
 * item form, so their keys join with NEI items and recipe slots: {@code r} is the registry name of
 * {@code Item.getItemFromBlock(block)} and {@code m} is {@code block.damageDropped(meta)} for the variation's
 * placed block and meta. Members keep Chisel's order and appear once; a block with no item form is left out and
 * counted. A group with fewer than two members carves nothing and is left out; its ore name is written when it has
 * one.
 */
public final class Chisel implements Collector {

    private static final String UTILS = "com.cricketcraft.chisel.api.carving.CarvingUtils";
    private static final String REGISTRY = "com.cricketcraft.chisel.api.carving.ICarvingRegistry";
    private static final String GROUP = "com.cricketcraft.chisel.api.carving.ICarvingGroup";
    private static final String VARIATION = "com.cricketcraft.chisel.api.carving.ICarvingVariation";

    @Override
    public String id() {
        return "chisel";
    }

    @Override
    public Side side() {
        return Side.SERVER;
    }

    @Override
    public boolean present() {
        try {
            Class.forName(UTILS, false, Chisel.class.getClassLoader());
            return true;
        } catch (ClassNotFoundException absent) {
            return false;
        }
    }

    @Override
    public void collect(Sink sink) throws Exception {
        Object registry = Class.forName(UTILS).getMethod("getChiselRegistry").invoke(null);
        if (registry == null) throw new IllegalStateException("CarvingUtils.getChiselRegistry() returned null");
        Class<?> registryType = Class.forName(REGISTRY);
        Class<?> groupType = Class.forName(GROUP);
        Class<?> variationType = Class.forName(VARIATION);
        Method names = registryType.getMethod("getSortedGroupNames");
        Method group = registryType.getMethod("getGroup", String.class);
        Method variations = groupType.getMethod("getVariations");
        Method oreName = groupType.getMethod("getOreName");
        Method block = variationType.getMethod("getBlock");
        Method blockMeta = variationType.getMethod("getBlockMeta");

        Skips skipped = new Skips("group");
        Skips dropped = new Skips("member");
        try {
            for (Object name : (List<?>) names.invoke(registry)) {
                Json.Obj record;
                try {
                    Object g = group.invoke(registry, String.valueOf(name));
                    if (g == null) {
                        skipped.add("no group behind its name");
                        continue;
                    }
                    Set<String> seen = new LinkedHashSet<String>();
                    List<Object> members = Json.arr();
                    for (Object variation : (List<?>) variations.invoke(g)) {
                        Block b = (Block) block.invoke(variation);
                        int worldMeta = ((Integer) blockMeta.invoke(variation)).intValue();
                        Item item = b == null ? null : Item.getItemFromBlock(b);
                        String registryName = Forms.registryName(item);
                        if (registryName == null) {
                            dropped.add("a block with no item form");
                            continue;
                        }
                        int meta = b.damageDropped(worldMeta);
                        if (meta < 0 || meta > Forms.MAX_META) {
                            dropped.add("an item meta outside 0-32767");
                            continue;
                        }
                        if (!seen.add(registryName + "@" + meta)) continue;
                        members.add(Json.obj().put("r", registryName).put("m", Integer.valueOf(meta)));
                    }
                    if (members.size() < 2) {
                        skipped.add("fewer than two members");
                        continue;
                    }
                    record = Json.obj().put("group", String.valueOf(name));
                    Object ore = oreName.invoke(g);
                    if (ore != null && !ore.toString().isEmpty()) record.put("ore", ore.toString());
                    record.put("members", members);
                } catch (Throwable t) {
                    if (t instanceof LimitReached) throw (LimitReached) t;
                    if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
                    Run.LOG.warn("almanac: chisel group {} could not be read", name, t);
                    skipped.threw(t);
                    continue;
                }
                sink.write(record);
            }
        } finally {
            skipped.note(sink);
            dropped.note(sink);
        }
    }
}
