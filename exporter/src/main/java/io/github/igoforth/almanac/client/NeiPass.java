package io.github.igoforth.almanac.client;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;

import net.minecraft.item.ItemStack;

import codechicken.nei.PositionedStack;
import codechicken.nei.recipe.GuiCraftingRecipe;
import codechicken.nei.recipe.GuiRecipeTab;
import codechicken.nei.recipe.HandlerInfo;
import codechicken.nei.recipe.ICraftingHandler;
import codechicken.nei.recipe.IRecipeHandler;
import codechicken.nei.recipe.RecipeCatalysts;
import codechicken.nei.recipe.ShapedRecipeHandler;
import codechicken.nei.recipe.ShapelessRecipeHandler;
import codechicken.nei.recipe.TemplateRecipeHandler;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.reflect.Reflect;
import io.github.igoforth.almanac.run.Run;

/**
 * One read of every NEI recipe page, ported from alu's {@code NeiExport}, shared by {@code nei-recipes} (which
 * writes the recipes as they are read) and {@code nei-pages} (which writes the page records afterwards). Pages are
 * NEI's crafting handlers in its order; a page's {@code index} is that position.
 * <p>
 * A page is read whole ({@code read: "all"}) when the handler loads all of its recipes for its overlay id or for
 * one of its transfer rects, as GregTech's and most template handlers do. Otherwise it is asked for the recipes of
 * every NEI-listed item ({@code "per-item"}), within a budget per page of {@code almanac.limit.nei-recipes}
 * seconds (alu's 480 s by default) and 200 errors; a page that runs out is {@code truncated}.
 * <p>
 * A slot holds every permutation NEI cycles through, uncapped; fluid display items become fluid forms. Crafting-grid
 * pages give each input its grid index. GregTech pages draw their outputs among the "other" stacks; those marked as
 * outputs ({@code FixedPositionedStack.isInput() == false}) are written to {@code out} once, their real stack size
 * and chance are used, non-consumed inputs get {@code consumed: false}, and eut/ticks/special/fake come from the
 * cached {@code GTRecipe}.
 */
final class NeiPass {

    private static final double DEFAULT_PAGE_SECONDS = 480;
    private static final int PAGE_ERRORS = 200;
    private static final String GT_HANDLER = "gregtech.nei.GTNEIDefaultHandler";
    private static final String GT_LEGACY_HANDLER = "gregtech.nei.GT_NEI_DefaultHandler";
    private static final String GT_POSITIONED = "gregtech.nei.GTNEIDefaultHandler$FixedPositionedStack";
    private static final String GT_LEGACY_POSITIONED = "gregtech.nei.GT_NEI_DefaultHandler$FixedPositionedStack";

    private List<Json.Obj> pages;
    final Skips skippedRecipes = new Skips("recipe");
    final Skips nulledSlots = new Skips("slot written as null");
    final Skips skippedMachines = new Skips("catalyst");
    /** Pages whose NEI id could not be read; they are written without {@code handlerId}. */
    final Skips idless = new Skips("page id");
    private boolean derivedIds;
    final List<String> pageNotes = new ArrayList<String>();

    boolean done() {
        return pages != null;
    }

    List<Json.Obj> pages() {
        return pages;
    }

    /** Reads every page; recipes go to {@code recipes}, or are only counted when it is {@code null}. */
    void read(Sink recipes) {
        List<ICraftingHandler> handlers = new ArrayList<ICraftingHandler>(GuiCraftingRecipe.craftinghandlers);
        handlers.addAll(GuiCraftingRecipe.serialCraftingHandlers);
        double seconds = Run.limitSeconds("nei-recipes");
        long budget = (long) ((seconds < 0 ? DEFAULT_PAGE_SECONDS : seconds) * 1000);
        List<Json.Obj> read = new ArrayList<Json.Obj>(handlers.size());
        Run.LOG.info("almanac: reading {} NEI recipe pages", Integer.valueOf(handlers.size()));
        NeiList listed = null;
        for (int index = 0; index < handlers.size(); index++) {
            ICraftingHandler h = handlers.get(index);
            Page page = new Page(index, h);
            long start = System.currentTimeMillis();
            try {
                IRecipeHandler all = everything(h);
                if (all != null) {
                    page.read = "all";
                    for (int i = 0; i < all.numRecipes(); i++) emit(page, all, i, null, recipes);
                } else {
                    page.read = "per-item";
                    if (listed == null) listed = NeiList.read();
                    perItem(page, h, listed, start + budget, recipes);
                }
            } catch (Throwable t) {
                rethrowFatal(t);
                page.truncated = true;
                Run.LOG.error("almanac: NEI page {} ({}) failed after {} recipes", Integer.valueOf(index),
                    h.getClass().getName(), Integer.valueOf(page.recipes), t);
                pageNotes.add("page " + index + " (" + h.getClass().getName() + ") stopped after " + page.recipes
                    + " recipes: threw " + t);
            }
            read.add(page.toJson(this));
            Run.LOG.info("almanac: NEI page {} \"{}\" {}: {} recipes, {} ({} ms)", Integer.valueOf(index), page.name,
                h.getClass().getName(), Integer.valueOf(page.recipes), page.read + (page.truncated ? ", truncated" : ""),
                Long.valueOf(System.currentTimeMillis() - start));
        }
        pages = read;
    }

    /** What one page is and how its read went. */
    private static final class Page {

        final int index;
        final ICraftingHandler handler;
        final String name;
        final boolean grid;
        String read = "per-item";
        boolean truncated;
        int recipes;

        Page(int index, ICraftingHandler handler) {
            this.index = index;
            this.handler = handler;
            String title;
            try {
                title = Text.plain(handler.getRecipeName());
            } catch (Throwable t) {
                title = "";
            }
            this.name = title;
            this.grid = handler instanceof ShapedRecipeHandler || handler instanceof ShapelessRecipeHandler;
        }

        Json.Obj toJson(NeiPass pass) {
            Json.Obj o = Json.obj().put("index", Integer.valueOf(index));
            String id = pass.recipeId(handler);
            if (id != null) o.put("handlerId", id);
            o.put("handlerClass", handler.getClass().getName());
            String overlay = string(() -> handler.getOverlayIdentifier());
            if (overlay != null) o.put("overlay", overlay);
            o.put("name", name);
            String mod = mod(handler);
            if (mod != null) o.put("mod", mod);
            String gtMap = gtMap(handler);
            if (gtMap != null) o.put("gtMap", gtMap);
            return o.put("grid", Boolean.valueOf(grid))
                .put("read", read)
                .put("truncated", Boolean.valueOf(truncated))
                .put("recipes", Integer.valueOf(recipes))
                .put("machines", pass.machines(handler));
        }
    }

    /** A non-empty string from a handler getter, or {@code null}; handlers built against older NEI may throw. */
    private static String string(Callable<String> getter) {
        try {
            String s = getter.call();
            return s == null || s.isEmpty() ? null : s;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * NEI's own id for a page, the key it files catalysts and tab info under: {@code RecipeCatalysts.getRecipeID},
     * which is the overlay id when the handler has one, else {@code getHandlerId()}, except for the handler classes
     * NEI forces to their class name. An NEI without that method gets the same rule applied here, with a note.
     */
    String recipeId(ICraftingHandler h) {
        try {
            String id = RecipeCatalysts.getRecipeID(h);
            return id == null || id.isEmpty() ? null : id;
        } catch (LinkageError old) {
            if (!derivedIds) {
                derivedIds = true;
                pageNotes.add("this NEI has no RecipeCatalysts.getRecipeID; handlerId is the overlay id, else "
                    + "getHandlerId()");
            }
            String overlay = string(() -> h.getOverlayIdentifier());
            return overlay != null ? overlay : string(() -> h.getHandlerId());
        } catch (Throwable t) {
            rethrowFatal(t);
            idless.threw(t);
            return null;
        }
    }

    /** The mod id NEI's tab info gives the page, or {@code null} when it has only the default info. */
    private static String mod(ICraftingHandler h) {
        try {
            HandlerInfo info = GuiRecipeTab.getHandlerInfo(h);
            if (info == null || info == GuiRecipeTab.DEFAULT_HANDLER_INFO) return null;
            String id = info.getModId();
            return id == null || id.isEmpty() ? null : id;
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean isGtHandler(Class<?> type) {
        return Reflect.isA(type, GT_HANDLER) || Reflect.isA(type, GT_LEGACY_HANDLER);
    }

    private static boolean isGtPositioned(PositionedStack ps) {
        String name = ps.getClass().getName();
        return name.equals(GT_POSITIONED) || name.equals(GT_LEGACY_POSITIONED);
    }

    /**
     * For a GregTech page, the recipe map its category belongs to ({@code RecipeMap.unlocalizedName} in 2.5.0+, or
     * {@code RecipeMapHandler.mRecipeMap.mUnlocalizedName} in 2.4.0–2.4.1).
     */
    private static String gtMap(ICraftingHandler h) {
        if (!isGtHandler(h.getClass())) return null;
        try {
            Object map = null;
            try {
                Object category = Reflect.get(Reflect.field(h.getClass(), "recipeCategory"), h);
                if (category != null) map = Reflect.get(Reflect.field(category.getClass(), "recipeMap"), category);
            } catch (IllegalStateException olderGt) {
                // 2.4.0–2.4.1 has no recipeCategory; read recipeMap or mRecipeMap directly below
            }
            if (map == null) map = Reflect.get(Reflect.field(h.getClass(), "recipeMap", "mRecipeMap"), h);
            if (map == null) return null;
            Object name = Reflect.get(Reflect.field(map.getClass(), "unlocalizedName", "mUnlocalizedName"), map);
            return name instanceof String && !((String) name).isEmpty() ? (String) name : null;
        } catch (Throwable t) {
            Run.LOG.warn("almanac: cannot read the recipe map of GT page {}", h.getClass().getName(), t);
            return null;
        }
    }

    /** The page's catalysts in NEI's order. */
    List<Object> machines(ICraftingHandler h) {
        List<Object> machines = Json.arr();
        List<PositionedStack> catalysts;
        try {
            catalysts = RecipeCatalysts.getRecipeCatalysts(h);
        } catch (Throwable t) {
            skippedMachines.threw(t);
            return machines;
        }
        if (catalysts == null) return machines;
        for (PositionedStack ps : catalysts) {
            if (ps == null || ps.item == null) continue;
            if (FluidDisplays.isDisplay(ps.item)) {
                skippedMachines.add("a fluid display");
                continue;
            }
            try {
                machines.add(Forms.stack(ps.item));
            } catch (Forms.Unrepresentable e) {
                skippedMachines.add(e.getMessage());
            }
        }
        return machines;
    }

    /**
     * The page with all of its recipes loaded, for pages that can load them all: the handler asked for its overlay
     * id, or for the output id of one of its transfer rects; the answer with the most recipes wins (alu).
     */
    private static IRecipeHandler everything(ICraftingHandler h) {
        List<String> asks = new ArrayList<String>();
        String overlay = string(() -> h.getOverlayIdentifier());
        if (overlay != null) asks.add(overlay);
        if (h instanceof TemplateRecipeHandler) {
            try {
                for (Object rect : ((TemplateRecipeHandler) h).transferRects) {
                    Object id = Reflect.get(Reflect.field(rect.getClass(), "outputId"), rect);
                    if (id instanceof String && !asks.contains(id)) asks.add((String) id);
                }
            } catch (Throwable ignored) {
                // a handler without readable transfer rects is asked for its overlay id only
            }
        }
        IRecipeHandler best = null;
        for (String ask : asks) {
            try {
                IRecipeHandler loaded = h.getRecipeHandler(ask);
                if (loaded != null && loaded.numRecipes() > 0
                    && (best == null || loaded.numRecipes() > best.numRecipes())) {
                    best = loaded;
                }
            } catch (Throwable t) {
                rethrowFatal(t);
            }
        }
        return best;
    }

    /** Asks the page for the recipes of every listed item; the same recipe found twice is written once. */
    private void perItem(Page page, ICraftingHandler h, NeiList listed, long deadline, Sink recipes) {
        Set<String> seen = new HashSet<String>();
        int errors = 0;
        for (NeiList.Entry entry : listed.entries) {
            if (System.currentTimeMillis() > deadline) {
                page.truncated = true;
                pageNotes.add("page " + page.index + " (" + h.getClass().getName() + ") ran out of its per-item budget");
                return;
            }
            IRecipeHandler found;
            int n;
            try {
                found = h.getRecipeHandler("item", entry.stack);
                n = found == null ? 0 : found.numRecipes();
            } catch (Throwable t) {
                rethrowFatal(t);
                if (++errors > PAGE_ERRORS) {
                    page.truncated = true;
                    pageNotes.add("page " + page.index + " (" + h.getClass().getName() + ") gave up after "
                        + PAGE_ERRORS + " errors; the last: " + t);
                    return;
                }
                continue;
            }
            for (int i = 0; i < n; i++) emit(page, found, i, seen, recipes);
        }
    }

    /** Reads recipe {@code i} of {@code h} and writes it, unless it is empty or already seen. */
    private void emit(Page page, IRecipeHandler h, int i, Set<String> seen, Sink recipes) {
        Json.Obj record;
        try {
            record = recipe(page, h, i);
        } catch (Throwable t) {
            rethrowFatal(t);
            skippedRecipes.threw(t);
            return;
        }
        if (record == null) return;
        if (seen != null && !seen.add(Json.write(record))) return;
        if (recipes != null) recipes.write(record);
        page.recipes++;
    }

    private Json.Obj recipe(Page page, IRecipeHandler h, int i) throws Exception {
        List<Object> in = slots(h.getIngredientStacks(i), page.grid, null);
        List<Object> out = Json.arr();
        List<PositionedStack> results;
        try {
            results = h.getResultStacks(i);
        } catch (LinkageError old) {
            PositionedStack result = h.getResultStack(i);
            results = new ArrayList<PositionedStack>();
            if (result != null) results.add(result);
        }
        out.addAll(slots(results, false, null));
        // NEI's default getResultStacks answers with the other stacks when a handler has no single result, as
        // GregTech's has not; a stack already read as a result is not read again among the others.
        Set<PositionedStack> read = Collections.newSetFromMap(new IdentityHashMap<PositionedStack, Boolean>());
        if (results != null) read.addAll(results);
        List<PositionedStack> rest = new ArrayList<PositionedStack>();
        List<PositionedStack> others = h.getOtherStacks(i);
        if (others != null) {
            for (PositionedStack ps : others) {
                if (!read.contains(ps)) rest.add(ps);
            }
        }
        List<Object> other = slots(rest, false, out);
        if (in.isEmpty() && out.isEmpty() && other.isEmpty()) return null;
        Json.Obj record = Json.obj()
            .put("page", Integer.valueOf(page.index))
            .put("in", in)
            .put("out", out)
            .put("other", other);
        gregTech(h, i, record);
        return record;
    }

    /**
     * The slots of a list of positioned stacks. A GregTech output among them goes to {@code outputs} instead when
     * that is given (GregTech draws its outputs as "other" stacks).
     */
    private List<Object> slots(List<PositionedStack> stacks, boolean grid, List<Object> outputs) {
        List<Object> slots = Json.arr();
        if (stacks == null) return slots;
        for (PositionedStack ps : stacks) {
            if (ps == null) continue;
            Json.Obj slot;
            try {
                slot = slot(ps, grid);
                // A positioned stack that draws nothing is not a slot.
                if (slot == null) continue;
            } catch (Forms.Unrepresentable e) {
                nulledSlots.add(e.getMessage());
                slot = null;
            }
            (outputs != null && isGregTechOutput(ps) ? outputs : slots).add(slot);
        }
        return slots;
    }

    /** Every permutation of a positioned stack, fluid displays as fluids; {@code null} for an empty one. */
    private Json.Obj slot(PositionedStack ps, boolean grid) {
        ItemStack[] permutations = ps.items;
        if (permutations == null || permutations.length == 0) permutations = new ItemStack[] { ps.item };
        Integer realSize = gregTechInt(ps, "realStackSize");
        List<Object> members = Json.arr();
        for (ItemStack permutation : permutations) {
            if (permutation == null || permutation.getItem() == null) continue;
            if (FluidDisplays.isDisplay(permutation)) {
                Json.Obj fluid = FluidDisplays.fluid(permutation);
                if (fluid == null) throw new Forms.Unrepresentable("a fluid display NEI cannot resolve");
                members.add(fluid);
            } else {
                Json.Obj stack = Forms.stack(permutation);
                if (realSize != null && permutations.length == 1) stack.put("n", realSize);
                members.add(stack);
            }
        }
        if (members.isEmpty()) return null;
        Json.Obj ingredient;
        if (members.size() == 1) {
            ingredient = (Json.Obj) members.get(0);
        } else {
            // The count of a list is GregTech's real stack size, else the first member's count or litres.
            Json.Obj first = (Json.Obj) members.get(0);
            Object n = realSize != null ? realSize : first.get("n") != null ? first.get("n") : first.get("l");
            ingredient = Forms.alternatives(members, null, ((Number) n).intValue());
        }
        Json.Obj slot = Forms.slot(ingredient);
        if (grid) {
            // NEI draws the crafting grid from (25, 6) in steps of 18.
            int col = Math.round((ps.relx - 25) / 18f), row = Math.round((ps.rely - 6) / 18f);
            if (col >= 0 && col < 3 && row >= 0 && row < 3) slot.put("grid", Integer.valueOf(row * 3 + col));
        }
        if (Boolean.TRUE.equals(gregTechBoolean(ps, "isNotConsumed"))) Forms.kept(slot);
        // GregTech's chance in 1/10000: to be used up for an input, to appear for an output; 10000 is always.
        // In 2.9.0+ the field is `chance` (10000 = always, 0 = 0%). In 2.4.0–2.8.4 the field is `mChance` and
        // non-chance slots (including all inputs) carry 0, so only `0 < mChance < 10000` (`isChanceBased()`) is a
        // real chance.
        Integer chance = gregTechInt(ps, "chance");
        if (chance != null) {
            Forms.chance(slot, chance.intValue());
        } else {
            Integer legacyChance = gregTechInt(ps, "mChance");
            if (legacyChance != null && legacyChance.intValue() > 0 && legacyChance.intValue() < Forms.ALWAYS) {
                Forms.chance(slot, legacyChance.intValue());
            }
        }
        return slot;
    }

    /**
     * Whether a stack from {@code getOtherStacks} is a GregTech recipe output. In 2.9.0+, {@code FixedPositionedStack}
     * exposes {@code isInput()}; in 2.4.0–2.8.4 it does not, and {@code CachedDefaultRecipe.getOtherStacks()} returns
     * {@code mOutputs} directly, so every {@code FixedPositionedStack} there is an output.
     */
    private static boolean isGregTechOutput(PositionedStack ps) {
        if (!isGtPositioned(ps)) return false;
        Boolean input = gregTechBoolean(ps, "isInput");
        return input == null || !input.booleanValue();
    }

    private static Integer gregTechInt(PositionedStack ps, String... fields) {
        if (!isGtPositioned(ps)) return null;
        try {
            return Integer.valueOf(Reflect.getInt(Reflect.field(ps.getClass(), fields), ps));
        } catch (Throwable t) {
            return null;
        }
    }

    private static Boolean gregTechBoolean(PositionedStack ps, String method) {
        if (!isGtPositioned(ps)) return null;
        try {
            return (Boolean) Reflect.method(ps.getClass(), new Class<?>[0], method).invoke(ps);
        } catch (Throwable t) {
            return null;
        }
    }

    /** eut, ticks, special and fake from the {@code GTRecipe} behind a GregTech page's cached recipe. */
    private static void gregTech(IRecipeHandler h, int i, Json.Obj record) {
        if (!(h instanceof TemplateRecipeHandler) || !isGtHandler(h.getClass())) return;
        try {
            Object cached = ((TemplateRecipeHandler) h).arecipes.get(i);
            Field recipeField = Reflect.field(cached.getClass(), "mRecipe");
            Object recipe = Reflect.get(recipeField, cached);
            if (recipe == null) return;
            Class<?> type = recipe.getClass();
            long eut = ((Number) Reflect.get(Reflect.field(type, "mEUt"), recipe)).longValue();
            int ticks = Reflect.getInt(Reflect.field(type, "mDuration"), recipe);
            record.put("eut", Long.valueOf(eut));
            if (ticks >= 0) record.put("ticks", Integer.valueOf(ticks));
            record.put("special", Integer.valueOf(Reflect.getInt(Reflect.field(type, "mSpecialValue"), recipe)));
            record.put("fake", Reflect.get(Reflect.field(type, "mFakeRecipe"), recipe));
        } catch (Throwable t) {
            rethrowFatal(t);
        }
    }

    static void rethrowFatal(Throwable t) {
        if (t instanceof LimitReached) throw (LimitReached) t;
        if (t instanceof VirtualMachineError) throw (VirtualMachineError) t;
    }

    /** Notes for whichever collector reports this pass. */
    void notes(Sink sink) {
        for (String note : pageNotes) sink.note(note);
        skippedRecipes.note(sink);
        nulledSlots.note(sink);
        skippedMachines.note(sink);
        idless.note(sink);
    }
}
