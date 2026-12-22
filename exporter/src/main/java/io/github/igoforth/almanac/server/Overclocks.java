package io.github.igoforth.almanac.server;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.reflect.Reflect;

/**
 * {@code gregtech-overclocks} ({@code OverclockRecord}): what GregTech's {@code OverclockCalculator} makes of a recipe
 * at every voltage tier from its own up. The result depends only on the profile, EU/t, ticks and (for heat) the
 * special value, so each distinct combination is written once, and a {@code profile} record per map says which
 * profile its recipes use. Heat and coil tiers come from {@code HeatingCoilLevel}. Profiles are the oracle's:
 * {@code standard}, {@code perfect}, {@code ebf-heat}, {@code pyrolyse-coil}, {@code cracker-coil}.
 */
final class Overclocks extends Registry {

    private static final String CALCULATOR = "gregtech.api.util.OverclockCalculator";

    private Class<?> calculator;
    private long[] voltages;

    Overclocks() {
        super("gregtech-overclocks", CALCULATOR, "overclock");
    }

    static String profile(String map) {
        if ("gt.recipe.blastfurnace".equals(map)) return "ebf-heat";
        if ("gt.recipe.pyro".equals(map)) return "pyrolyse-coil";
        if ("gt.recipe.craker".equals(map)) return "cracker-coil";
        if ("gt.recipe.largechemicalreactor".equals(map)) return "perfect";
        return "standard";
    }

    @Override
    void entries(Sink sink) throws Exception {
        calculator = Class.forName(CALCULATOR);
        voltages = (long[]) Class.forName("gregtech.api.enums.GTValues").getField("V").get(null);
        Class<?> mapClass = Class.forName("gregtech.api.recipe.RecipeMap");
        Class<?> recipeClass = Class.forName("gregtech.api.util.GTRecipe");
        Map<?, ?> maps = (Map<?, ?>) Reflect.get(Reflect.field(mapClass, "ALL_RECIPE_MAPS"), null);
        TreeMap<String, TreeSet<List<Integer>>> wanted = new TreeMap<String, TreeSet<List<Integer>>>();
        for (Object map : maps.values()) {
            String id = String.valueOf(Reflect.get(Reflect.field(mapClass, "unlocalizedName"), map));
            String profile = profile(id);
            boolean any = false;
            Collection<?> recipes = (Collection<?>) mapClass.getMethod("getAllRecipes").invoke(map);
            for (Object recipe : new ArrayList<Object>(recipes)) {
                int eut = Reflect.getInt(Reflect.field(recipeClass, "mEUt"), recipe);
                int ticks = Reflect.getInt(Reflect.field(recipeClass, "mDuration"), recipe);
                if (eut <= 0 || ticks <= 0 || !flag(recipeClass, "mEnabled", recipe)
                    || flag(recipeClass, "mFakeRecipe", recipe)) continue;
                int heat = "ebf-heat".equals(profile)
                    ? Reflect.getInt(Reflect.field(recipeClass, "mSpecialValue"), recipe)
                    : 0;
                TreeSet<List<Integer>> set = wanted.get(profile);
                if (set == null) wanted.put(profile, set = new TreeSet<List<Integer>>(Overclocks::compare));
                set.add(Arrays.asList(Integer.valueOf(eut), Integer.valueOf(ticks), Integer.valueOf(heat)));
                any = true;
            }
            if (any) sink.write(Json.obj().put("type", "profile").put("map", id).put("profile", profile));
        }
        Object[] coils = Class.forName("gregtech.api.enums.HeatingCoilLevel").getEnumConstants();
        for (Map.Entry<String, TreeSet<List<Integer>>> entry : wanted.entrySet()) {
            final String profile = entry.getKey();
            boolean coiled = profile.endsWith("-coil") || "ebf-heat".equals(profile);
            for (final List<Integer> r : entry.getValue()) {
                if (!coiled) {
                    entry(sink, () -> variants(profile, r, null));
                    continue;
                }
                for (final Object coil : coils) {
                    if (((Number) call(coil, "getTier")).intValue() >= 0) entry(sink, () -> variants(profile, r, coil));
                }
            }
        }
    }

    private Json.Obj variants(String profile, List<Integer> recipe, Object coil) throws Exception {
        int eut = recipe.get(0).intValue();
        int heat = recipe.get(2).intValue();
        List<Object> tiers = Json.arr();
        for (int tier = 0; tier < 15 && tier < voltages.length; tier++) {
            if (voltages[tier] < eut) continue;
            Object c = calculator.getConstructor().newInstance();
            set(c, "setRecipeEUt", long.class, Long.valueOf(eut));
            set(c, "setEUt", long.class, Long.valueOf(voltages[tier]));
            set(c, "setDuration", int.class, recipe.get(1));
            int coilTier = coil == null ? 0 : ((Number) call(coil, "getTier")).intValue();
            if ("perfect".equals(profile)) {
                call(c, "enablePerfectOC");
            } else if ("ebf-heat".equals(profile)) {
                int machine = ((Number) call(coil, "getHeat")).intValue() + 100 * (tier - 2);
                if (heat > machine) continue;
                set(c, "setRecipeHeat", int.class, Integer.valueOf(heat));
                set(c, "setMachineHeat", int.class, Integer.valueOf(machine));
                set(c, "setHeatOC", boolean.class, Boolean.TRUE);
                set(c, "setHeatDiscount", boolean.class, Boolean.TRUE);
            } else if ("pyrolyse-coil".equals(profile)) {
                set(c, "setDurationModifier", double.class, Double.valueOf(2.0D / (1.0D + coilTier)));
            } else if ("cracker-coil".equals(profile)) {
                set(c, "setEUtDiscount", double.class, Double.valueOf(1.0D - Math.min(0.1D * (coilTier + 1), 0.5D)));
            }
            call(c, "calculate");
            long consumption = ((Number) call(c, "getConsumption")).longValue();
            if (consumption < 0 || consumption > Forms.MAX_SAFE_INTEGER) {
                throw new Forms.Unrepresentable("an EU/t outside the safe integers");
            }
            tiers.add(
                new ArrayList<Object>(
                    Arrays.asList(Integer.valueOf(tier), call(c, "getDuration"), Long.valueOf(consumption))));
        }
        if (tiers.isEmpty()) return null;
        Json.Obj record = Json.obj().put("type", "overclock").put("profile", profile).put("eut", recipe.get(0))
            .put("ticks", recipe.get(1)).put("heat", recipe.get(2));
        if (coil != null) record.put("coil", ((Enum<?>) coil).name());
        return record.put("tiers", tiers);
    }

    private void set(Object target, String name, Class<?> type, Object value) throws Exception {
        Method method = calculator.getMethod(name, type);
        method.invoke(target, value);
    }

    private static boolean flag(Class<?> type, String name, Object recipe) {
        return ((Boolean) Reflect.get(Reflect.field(type, name), recipe)).booleanValue();
    }

    private static int compare(List<Integer> a, List<Integer> b) {
        for (int i = 0; i < a.size(); i++) {
            int c = a.get(i).compareTo(b.get(i));
            if (c != 0) return c;
        }
        return 0;
    }
}
