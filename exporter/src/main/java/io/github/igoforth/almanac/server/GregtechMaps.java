package io.github.igoforth.almanac.server;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.server.gregtech.ClassicEra;
import io.github.igoforth.almanac.server.gregtech.Era;
import io.github.igoforth.almanac.server.gregtech.LegacyEra;

/**
 * {@code gregtech-maps} ({@code GtRecord}): every GT recipe map with its catalysts, then its recipes. The reading is
 * done by the era adapter matching the GT API this game ships (DESIGN §12.6, checked across 2.4.0–2.9.3 on
 * 2026-12-21); with none, the collector is {@code absent}:
 * <ol>
 * <li><b>rework</b> (2.9.0–2.9.3, daily; GT 5.09.54.265+): {@code GTRecipe} with {@code mOutputChances};</li>
 * <li><b>post-rename</b> (2.7.0–2.8.4; GT 5.09.50.103–5.09.51.482): {@code GTRecipe} without {@code mOutputChances};</li>
 * <li><b>pre-rename</b> (2.5.0–2.6.1; GT 5.09.44.107–5.09.45.168): {@code RecipeMap} with {@code GT_Recipe};</li>
 * <li><b>legacy</b> (2.4.0–2.4.1; GT 5.09.43.192–5.09.44.25): {@code GT_Recipe$GT_Recipe_Map}.</li>
 * </ol>
 */
public final class GregtechMaps implements Collector {

    private static final String REWORK_ADAPTER = "io.github.igoforth.almanac.server.gregtech.rework.ReworkEra";

    private enum Detected {
        REWORK,
        POST_RENAME,
        PRE_RENAME,
        LEGACY
    }

    @Override
    public String id() {
        return "gregtech-maps";
    }

    @Override
    public Side side() {
        return Side.SERVER;
    }

    @Override
    public boolean present() {
        return detect() != null;
    }

    @Override
    public void collect(Sink sink) throws Exception {
        Detected era = detect();
        if (era == null) throw new IllegalStateException("no GT API era is present");
        Era adapter;
        switch (era) {
            case REWORK:
                adapter = (Era) Class.forName(REWORK_ADAPTER).newInstance();
                break;
            case POST_RENAME:
                adapter = ClassicEra.postRename();
                break;
            case PRE_RENAME:
                adapter = ClassicEra.preRename();
                break;
            case LEGACY:
                adapter = new LegacyEra();
                break;
            default:
                throw new IllegalStateException("unknown GT API era " + era);
        }
        adapter.collect(sink);
    }

    private static Detected detect() {
        Class<?> gtRecipe = load("gregtech.api.util.GTRecipe");
        if (gtRecipe != null) {
            return hasField(gtRecipe, "mOutputChances") ? Detected.REWORK : Detected.POST_RENAME;
        }
        if (load("gregtech.api.recipe.RecipeMap") != null && load("gregtech.api.util.GT_Recipe") != null) {
            return Detected.PRE_RENAME;
        }
        if (load("gregtech.api.util.GT_Recipe$GT_Recipe_Map") != null) {
            return Detected.LEGACY;
        }
        return null;
    }

    private static Class<?> load(String name) {
        try {
            return Class.forName(name, false, GregtechMaps.class.getClassLoader());
        } catch (ClassNotFoundException absent) {
            return null;
        }
    }

    private static boolean hasField(Class<?> type, String field) {
        try {
            type.getDeclaredField(field);
            return true;
        } catch (NoSuchFieldException absent) {
            return false;
        }
    }
}
