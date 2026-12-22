package io.github.igoforth.almanac.server;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import net.minecraft.item.ItemStack;
import net.minecraft.item.crafting.CraftingManager;
import net.minecraft.item.crafting.IRecipe;
import net.minecraft.item.crafting.ShapedRecipes;
import net.minecraft.item.crafting.ShapelessRecipes;
import net.minecraftforge.oredict.ShapedOreRecipe;
import net.minecraftforge.oredict.ShapelessOreRecipe;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Collector;

/**
 * {@code crafting} ({@code CraftingRecord}): the shaped and shapeless recipes in {@code CraftingManager}, vanilla
 * and Forge ore variants, subclasses included. Shaped inputs are row-major over {@code width × height} with
 * {@code null} for an empty cell. An ore-dictionary input is written as {@code {"any", "ore"?, "n": 1}}. Recipes of
 * any other class (dyeing, map cloning, fireworks …) compute their output at craft time and are counted in a note.
 */
public final class Crafting implements Collector {

    @Override
    public String id() {
        return "crafting";
    }

    @Override
    public Side side() {
        return Side.SERVER;
    }

    @Override
    public boolean present() {
        return true;
    }

    @Override
    public void collect(Sink sink) {
        // Forge's own private fields, which keep these names in every environment.
        Field width = Reflect.field(ShapedOreRecipe.class, "width");
        Field height = Reflect.field(ShapedOreRecipe.class, "height");
        OreNames ores = new OreNames();
        Skips skipped = new Skips("recipe");
        Skips dropped = new Skips("alternative");
        Map<String, Integer> unread = new TreeMap<String, Integer>();
        try {
            for (Object recipe : new ArrayList<Object>(CraftingManager.getInstance().getRecipeList())) {
                Json.Obj record;
                try {
                    record = record(recipe, width, height, ores, dropped);
                } catch (Forms.Unrepresentable e) {
                    skipped.add(e.getMessage());
                    continue;
                } catch (RuntimeException e) {
                    skipped.threw(e);
                    continue;
                }
                if (record == null) {
                    String type = recipe == null ? "null" : recipe.getClass().getName();
                    Integer n = unread.get(type);
                    unread.put(type, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
                    continue;
                }
                sink.write(record);
            }
        } finally {
            skipped.note(sink);
            dropped.note(sink);
            for (Map.Entry<String, Integer> entry : unread.entrySet()) {
                int n = entry.getValue().intValue();
                sink.note("skipped " + n + " recipe" + (n == 1 ? "" : "s") + " of class " + entry.getKey()
                    + ", which is neither shaped nor shapeless");
            }
        }
    }

    /** The record, or {@code null} for a recipe class this collector does not read. */
    private static Json.Obj record(Object recipe, Field width, Field height, OreNames ores, Skips dropped) {
        if (recipe instanceof ShapedRecipes) {
            ShapedRecipes r = (ShapedRecipes) recipe;
            return shaped(r.recipeWidth, r.recipeHeight, r.recipeItems, r, ores, dropped);
        }
        if (recipe instanceof ShapedOreRecipe) {
            ShapedOreRecipe r = (ShapedOreRecipe) recipe;
            return shaped(Reflect.getInt(width, r), Reflect.getInt(height, r), r.getInput(), r, ores, dropped);
        }
        if (recipe instanceof ShapelessRecipes) {
            ShapelessRecipes r = (ShapelessRecipes) recipe;
            return shapeless(r.recipeItems, r, ores, dropped);
        }
        if (recipe instanceof ShapelessOreRecipe) {
            ShapelessOreRecipe r = (ShapelessOreRecipe) recipe;
            return shapeless(r.getInput(), r, ores, dropped);
        }
        return null;
    }

    private static Json.Obj shaped(int width, int height, Object[] cells, IRecipe recipe, OreNames ores,
        Skips dropped) {
        if (width < 1 || width > 3 || height < 1 || height > 3) {
            throw new Forms.Unrepresentable("a width or height outside 1-3");
        }
        if (cells == null || cells.length != width * height) {
            throw new Forms.Unrepresentable("an input array whose length is not width x height");
        }
        return Json.obj()
            .put("shape", "shaped")
            .put("width", Integer.valueOf(width))
            .put("height", Integer.valueOf(height))
            .put("in", slots(Arrays.asList(cells), ores, dropped))
            .put("out", output(recipe));
    }

    private static Json.Obj shapeless(List<?> inputs, IRecipe recipe, OreNames ores, Skips dropped) {
        if (inputs == null) throw new Forms.Unrepresentable("no input list");
        return Json.obj()
            .put("shape", "shapeless")
            .put("in", slots(inputs, ores, dropped))
            .put("out", output(recipe));
    }

    private static Json.Obj output(IRecipe recipe) {
        ItemStack output = recipe.getRecipeOutput();
        if (output == null) throw new Forms.Unrepresentable("no output");
        return Forms.stack(output);
    }

    private static List<Object> slots(List<?> inputs, OreNames ores, Skips dropped) {
        List<Object> slots = Json.arr();
        for (Object input : inputs) slots.add(slot(input, ores, dropped));
        return slots;
    }

    /** One input as the game holds it: a stack, or the member list of an ore name; {@code null} stays empty. */
    static Json.Obj slot(Object input, OreNames ores, Skips dropped) {
        if (input == null) return null;
        if (input instanceof ItemStack) return Forms.slot(Forms.stack((ItemStack) input));
        if (input instanceof List) {
            List<?> list = (List<?>) input;
            List<Object> members = Json.arr();
            for (Object member : list) {
                if (!(member instanceof ItemStack)) {
                    dropped.add("a member that is not an ItemStack");
                    continue;
                }
                try {
                    members.add(Forms.stack((ItemStack) member));
                } catch (Forms.Unrepresentable e) {
                    dropped.add(e.getMessage());
                }
            }
            if (members.isEmpty()) throw new Forms.Unrepresentable("an ore-dictionary input with no members");
            return Forms.slot(Forms.alternatives(members, ores.nameOf(list), 1));
        }
        throw new Forms.Unrepresentable("an input of type " + input.getClass().getName());
    }
}
