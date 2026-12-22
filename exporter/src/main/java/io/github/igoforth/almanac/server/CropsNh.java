package io.github.igoforth.almanac.server;

import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.util.Collection;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import net.minecraft.item.ItemStack;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;

/**
 * {@code cropsnh-crops} ({@code NaturalRecord}): every CropsNH crop by its id. {@code out} is the drop table with its
 * weights out of 10000 per drop round (a larger weight always drops); {@code in} is the seed (stats 1/1/1), the soil and
 * the block under it, each at its own position and null when the crop has none.
 */
final class CropsNh extends Registry {

    CropsNh() {
        super("cropsnh-crops", "com.gtnewhorizon.cropsnh.farming.registries.CropRegistry", "crop");
    }

    @Override
    void entries(Sink sink) throws Exception {
        Object registry = Class.forName("com.gtnewhorizon.cropsnh.farming.registries.CropRegistry").getField("instance")
            .get(null);
        for (final Object crop : all(invoke(registry.getClass(), registry, "getAllInRegistrationOrder", LinkedList.class))) entry(sink, () -> crop(crop));
    }

    private static Json.Obj crop(Object crop) throws Exception {
        List<Object> in = Json.arr();
        ItemStack seed = seed(crop);
        in.add(seed == null ? null : Forms.kept(Forms.slot(Forms.stack(seed))));
        in.add(anyOf(all(card(crop, "getSoilsForNEI", List.class, Boolean.TRUE))));
        in.add(anyOf(all(card(crop, "getSubSoilsForNEI", List.class, Boolean.TRUE))));
        List<Object> out = Json.arr();
        for (Map.Entry<?, ?> drop : ((Map<?, ?>) card(crop, "getDropTable", Map.class)).entrySet()) {
            out.add(
                Forms.chance(
                    Forms.slot(Forms.stack((ItemStack) drop.getKey())),
                    Math.min(((Number) drop.getValue()).intValue(), Forms.ALWAYS)));
        }
        TreeSet<String> biomes = new TreeSet<String>();
        for (Object tag : all(card(crop, "getLikedBiomeTags", Set.class))) biomes.add(String.valueOf(tag));
        TreeSet<String> requirements = new TreeSet<String>();
        boolean machineOnly = false;
        for (Object requirement : all(card(crop, "getGrowthRequirements", Collection.class))) {
            machineOnly |= "MachineOnlyGrowthRequirement".equals(requirement.getClass().getSimpleName());
            requirements.add(String.valueOf(call(requirement, "getDescriptionForNEI")));
        }
        return Json.obj().put("key", String.valueOf(card(crop, "getId", String.class))).put("in", in).put("out", out)
            .put("other", Json.arr())
            .put("extra", Json.obj().put("name_key", String.valueOf(card(crop, "getUnlocalizedName", String.class)))
                .put("tier", card(crop, "getTier", int.class))
                .put("growth_duration", card(crop, "getGrowthDuration", int.class))
                .put(
                    "growth_cycle_ticks",
                    constant("com.gtnewhorizon.cropsnh.tileentity.TileEntityCropSticks", "TICK_RATE"))
                .put(
                    "growth_multiplier",
                    Integer.valueOf(
                        chance(constant("com.gtnewhorizon.cropsnh.handler.ConfigurationHandler", "growthMultiplier"))))
                .put("machine_only", Boolean.valueOf(machineOnly)).put("min_seed_bed_tier", card(crop, "getMinSeedBedTier", int.class))
                .put("breeding_tier", card(crop, "getMachineBreedingRecipeTier", int.class))
                .put("drop_chance", Integer.valueOf(chance(card(crop, "getDropChance", float.class))))
                .put("liked_biomes", String.join(",", biomes))
                .put("requirements", String.join("\n", requirements))
                .put("hidden", card(crop, "hideFromNEI", boolean.class)));
    }

    private static Object constant(String owner, String name) throws Exception {
        return Class.forName(owner).getField(name).get(null);
    }

    private static ItemStack seed(Object crop) throws Exception {
        Class<?> stats = Class.forName("com.gtnewhorizon.cropsnh.api.ISeedStats");
        Byte one = Byte.valueOf((byte) 1);
        Object lowest = Class.forName("com.gtnewhorizon.cropsnh.farming.SeedStats")
            .getConstructor(byte.class, byte.class, byte.class).newInstance(one, one, one);
        MethodHandle handle = MethodHandles.publicLookup()
            .findVirtual(
                Class.forName("com.gtnewhorizon.cropsnh.api.ICropCard"),
                "getSeedItem",
                MethodType.methodType(ItemStack.class, stats));
        return (ItemStack) call(handle, crop, lowest);
    }

    /**
     * Calls one method of the crop card. {@code Class.getMethod} would load every type the interface names, and some
     * exist only on a client; a method handle resolves this method alone.
     */
    private static Object card(Object crop, String name, Class<?> returns, Boolean... flag) throws Exception {
        return invoke(Class.forName("com.gtnewhorizon.cropsnh.api.ICropCard"), crop, name, returns, flag);
    }

    private static Object invoke(Class<?> owner, Object target, String name, Class<?> returns, Boolean... flag)
        throws Exception {
        MethodType type = flag.length == 0 ? MethodType.methodType(returns)
            : MethodType.methodType(returns, boolean.class);
        MethodHandle handle = MethodHandles.publicLookup().findVirtual(owner, name, type);
        return flag.length == 0 ? call(handle, target) : call(handle, target, flag[0]);
    }

    private static Object call(MethodHandle handle, Object... arguments) throws Exception {
        try {
            return handle.invokeWithArguments(arguments);
        } catch (Exception | Error e) {
            throw e;
        } catch (Throwable t) {
            throw new IllegalStateException(t);
        }
    }
}
