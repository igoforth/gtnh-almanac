package io.github.igoforth.almanac.server;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import net.minecraft.enchantment.Enchantment;
import net.minecraft.enchantment.EnchantmentData;
import net.minecraft.item.ItemStack;
import net.minecraft.world.biome.BiomeGenBase;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;

/**
 * {@code kubatech-mobs} ({@code NaturalRecord}): the Extreme Entity Crusher's recipe of every mob, by entity name.
 * {@code drops} runs parallel to {@code out} with what a slot cannot hold: kind, looting, player-only, random
 * enchantment and damage, and the conditions that change the chance.
 */
final class Mobs extends Registry {

    private static final String LOADER = "kubatech.loaders.MobHandlerLoader";

    Mobs() {
        super("kubatech-mobs", LOADER, "mob");
    }

    @Override
    void entries(Sink sink) throws Exception {
        Field map = Class.forName(LOADER).getField("recipeMap");
        if (((Map<?, ?>) map.get(null)).isEmpty()) {
            Class.forName("com.kuba6000.mobsinfo.loader.MobRecipeLoader").getMethod("processMobRecipeMap").invoke(null);
        }
        for (final Map.Entry<?, ?> mob : ((Map<?, ?>) map.get(null)).entrySet()) {
            entry(sink, () -> mob(String.valueOf(mob.getKey()), mob.getValue()));
        }
    }

    private static Json.Obj mob(String key, Object crusher) throws Exception {
        Object recipe = field(crusher, "recipe");
        List<Object> out = Json.arr();
        List<Object> drops = Json.arr();
        for (Object drop : (List<?>) field(crusher, "mOutputs")) {
            out.add(
                Forms.chance(
                    Forms.slot(Forms.stack((ItemStack) field(drop, "stack"))),
                    ((Number) field(drop, "chance")).intValue()));
            Json.Obj facts = Json.obj().put("type", ((Enum<?>) field(drop, "type")).name())
                .put("looting", field(drop, "lootable")).put("playerOnly", field(drop, "playerOnly"))
                .put("variable", field(drop, "variableChance"));
            Object enchant = field(drop, "enchantable");
            if (enchant != null) facts.put("enchant", enchant);
            Map<?, ?> damages = (Map<?, ?>) field(drop, "damages");
            if (damages != null && !damages.isEmpty()) {
                TreeMap<Integer, Object> sorted = new TreeMap<Integer, Object>();
                for (Map.Entry<?, ?> e : damages.entrySet()) sorted.put((Integer) e.getKey(), e.getValue());
                List<Object> pairs = Json.arr();
                for (Map.Entry<Integer, Object> e : sorted.entrySet()) {
                    List<Object> pair = Json.arr();
                    pair.add(e.getKey());
                    pair.add(e.getValue());
                    pairs.add(pair);
                }
                facts.put("damages", pairs);
            }
            List<Object> conditions = Json.arr();
            for (Object modifier : all(field(drop, "chanceModifiers"))) {
                conditions.add(condition(modifier));
            }
            if (!conditions.isEmpty()) facts.put("conditions", conditions);
            drops.add(facts);
        }
        return Json.obj().put("key", key).put("eut", integer(field(crusher, "mEUt")))
            .put("ticks", integer(field(crusher, "mDuration"))).put("in", Json.arr()).put("out", out)
            .put("other", Json.arr())
            .put("extra", Json.obj().put("max_health", whole(field(recipe, "maxEntityHealth")))
                .put("peaceful", field(recipe, "isPeacefulAllowed"))
                .put("infernal_allowed", field(recipe, "infernalityAllowed"))
                .put("always_infernal", field(recipe, "alwaysinfernal")))
            .put("drops", drops);
    }

    /**
     * {@code <class>(<field>=<value>, …)}. The mod's own description exists only on a client, so the class and its
     * plain fields say what the condition is; a field of another type gives its class.
     */
    private static String condition(Object modifier) throws Exception {
        TreeMap<String, String> fields = new TreeMap<String, String>();
        for (Class<?> c = modifier.getClass(); c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field field : c.getDeclaredFields()) {
                if (Modifier.isStatic(field.getModifiers()) || field.isSynthetic()) continue;
                field.setAccessible(true);
                fields.put(field.getName(), value(field.get(modifier)));
            }
        }
        String name = modifier.getClass().getName();
        StringBuilder out = new StringBuilder(name.substring(Math.max(name.lastIndexOf('.'), name.lastIndexOf('$')) + 1));
        String separator = "(";
        for (Map.Entry<String, String> e : fields.entrySet()) {
            out.append(separator).append(e.getKey()).append('=').append(e.getValue());
            separator = ", ";
        }
        return fields.isEmpty() ? out.toString() : out.append(')').toString();
    }

    /** A float as an integer when it is one, else in the exact form of {@link Forms#extraValue}. */
    private static Object whole(Object number) {
        double value = ((Number) number).doubleValue();
        return value == (int) value ? Integer.valueOf((int) value) : Forms.extraValue(number);
    }

    private static String value(Object value) {
        if (value == null) return "null";
        if (value instanceof BiomeGenBase) return ((BiomeGenBase) value).biomeName;
        if (value instanceof Enchantment) return ((Enchantment) value).getName();
        if (value instanceof EnchantmentData) {
            EnchantmentData data = (EnchantmentData) value;
            return data.enchantmentobj.getName() + " " + data.enchantmentLevel;
        }
        Object plain = Forms.extraValue(value);
        return plain == null ? value.getClass().getName() : plain.toString();
    }
}
