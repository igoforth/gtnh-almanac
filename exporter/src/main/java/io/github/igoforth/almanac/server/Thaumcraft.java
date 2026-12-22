package io.github.igoforth.almanac.server;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import net.minecraft.enchantment.Enchantment;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;

/**
 * {@code thaumcraft} ({@code ThaumcraftRecord}): arcane, crucible and infusion recipes from {@code ThaumcraftApi},
 * and the essentia of every item with registered aspects. Aspects go to {@code aspects} by tag. An infusion's first
 * input is the central item. An item registered for any meta keeps meta 32767.
 */
final class Thaumcraft extends Registry {

    private static final String API = "thaumcraft.api.ThaumcraftApi";
    private static final String CRAFTING = "thaumcraft.api.crafting.";

    Thaumcraft() {
        super("thaumcraft", API, "recipe");
    }

    @Override
    void entries(Sink sink) throws Exception {
        final OreNames ores = new OreNames();
        final Skips dropped = new Skips("alternative");
        Class<?> api = Class.forName(API);
        for (final Object recipe : new ArrayList<Object>((List<?>) api.getMethod("getCraftingRecipes").invoke(null))) {
            entry(sink, () -> recipe(recipe, ores, dropped));
        }
        dropped.note(sink);
        essentia(sink, api);
    }

    private Json.Obj recipe(Object r, OreNames ores, Skips dropped) throws Exception {
        List<Object> in = Json.arr();
        if (Reflect.isA(r.getClass(), CRAFTING + "ShapedArcaneRecipe")) {
            for (Object input : (Object[]) call(r, "getInput")) in.add(Crafting.slot(input, ores, dropped));
            return record("arcane", r, "getResearch", in, stackOut(call(r, "getRecipeOutput")))
                .put("width", field(r, "width")).put("height", field(r, "height"));
        }
        if (Reflect.isA(r.getClass(), CRAFTING + "ShapelessArcaneRecipe")) {
            for (Object input : (List<?>) call(r, "getInput")) in.add(Crafting.slot(input, ores, dropped));
            return record("arcane", r, "getResearch", in, stackOut(call(r, "getRecipeOutput")));
        }
        if (Reflect.isA(r.getClass(), CRAFTING + "CrucibleRecipe")) {
            in.add(Crafting.slot(field(r, "catalyst"), ores, dropped));
            return record("crucible", r, null, in, stackOut(call(r, "getRecipeOutput")));
        }
        if (Reflect.isA(r.getClass(), CRAFTING + "InfusionEnchantmentRecipe")) {
            for (ItemStack part : parts(field(r, "components"))) in.add(Crafting.slot(part, ores, dropped));
            Enchantment enchantment = (Enchantment) call(r, "getEnchantment");
            return record("infusion", r, "getResearch", in, Json.arr())
                .put("extra", Json.obj().put("enchantment", enchantment.getName()).put("xp", field(r, "recipeXP"))
                    .put("instability", field(r, "instability")));
        }
        if (Reflect.isA(r.getClass(), CRAFTING + "InfusionRecipe")) {
            ItemStack central = (ItemStack) call(r, "getRecipeInput");
            in.add(Crafting.slot(central, ores, dropped));
            for (ItemStack part : parts(call(r, "getComponents"))) in.add(Crafting.slot(part, ores, dropped));
            Object output = call(r, "getRecipeOutput");
            Json.Obj extra = Json.obj().put("instability", call(r, "getInstability"));
            // An array output is a tag set on the central item, which is then the result.
            if (output instanceof Object[]) {
                extra.put("sets_nbt", String.valueOf(((Object[]) output)[0]));
                output = central;
            }
            return record("infusion", r, "getResearch", in, stackOut(output)).put("extra", extra);
        }
        // The same list holds vanilla recipes that carry no aspects of their own.
        skipped.add("class " + r.getClass().getName() + ", which is no arcane, crucible or infusion recipe");
        return null;
    }

    private static Json.Obj record(String type, Object recipe, String research, List<Object> in, List<Object> out)
        throws Exception {
        Object key = research == null ? field(recipe, "key") : call(recipe, research);
        Json.Obj record = Json.obj().put("type", type).put("in", in).put("out", out)
            .put("aspects", aspects(field(recipe, "aspects")));
        if (key != null && !key.toString().isEmpty()) record.put("research", key.toString());
        return record;
    }

    private void essentia(Sink sink, Class<?> api) throws Exception {
        Class<?> list = Class.forName("thaumcraft.api.aspects.AspectList");
        Class<?> manager = Class.forName("thaumcraft.common.lib.crafting.ThaumcraftCraftingManager");
        final Method tags = manager.getMethod("getObjectTags", ItemStack.class);
        final Method bonus = manager.getMethod("getBonusTags", ItemStack.class, list);
        Map<?, ?> registered = (Map<?, ?>) api.getField("objectTags").get(null);
        for (final Object key : new ArrayList<Object>(registered.keySet())) {
            entry(sink, () -> {
                List<?> parts = (List<?>) key;
                if (parts.size() != 2 || !(parts.get(0) instanceof Item) || !(parts.get(1) instanceof Integer)) {
                    throw new Forms.Unrepresentable("aspects registered for something other than an item and a meta");
                }
                ItemStack stack = new ItemStack((Item) parts.get(0), 1, ((Integer) parts.get(1)).intValue());
                List<Object> aspects = aspects(bonus.invoke(null, stack, tags.invoke(null, stack)));
                if (aspects.isEmpty()) return null;
                return Json.obj().put("type", "essentia-smelting")
                    .put("in", one(Forms.slot(Forms.stack(stack)))).put("out", Json.arr())
                    .put("aspects", aspects);
            });
        }
    }

    /** Some mods register an infusion with no components at all. */
    private static ItemStack[] parts(Object components) {
        return components == null ? new ItemStack[0] : (ItemStack[]) components;
    }

    private static List<Object> one(Json.Obj slot) {
        List<Object> slots = Json.arr();
        slots.add(slot);
        return slots;
    }

    private static List<Object> stackOut(Object output) {
        if (!(output instanceof ItemStack)) throw new Forms.Unrepresentable("an output that is not an item stack");
        return one(Forms.slot(Forms.stack((ItemStack) output)));
    }

    /** {@code [[tag, amount], …]} by tag. */
    private static List<Object> aspects(Object list) throws Exception {
        List<Object> out = Json.arr();
        if (list == null) return out;
        java.util.TreeMap<String, Object> byTag = new java.util.TreeMap<String, Object>();
        for (Map.Entry<?, ?> e : ((Map<?, ?>) field(list, "aspects")).entrySet()) {
            if (e.getKey() != null) byTag.put(String.valueOf(call(e.getKey(), "getTag")), e.getValue());
        }
        for (Map.Entry<String, Object> e : byTag.entrySet()) {
            out.add(new ArrayList<Object>(Arrays.asList(e.getKey(), e.getValue())));
        }
        return out;
    }
}
