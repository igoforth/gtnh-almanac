package io.github.igoforth.almanac.server;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.server.gregtech.Era;

/**
 * {@code gregtech-maps} ({@code GtRecord}): every GT recipe map with its catalysts, then its recipes. The reading is
 * done by the era adapter whose marker class this game has; with none, the collector is {@code absent}.
 */
public final class GregtechMaps implements Collector {

    /**
     * Newest first: the class that marks an era, and the adapter compiled for it. The adapter is named as a string
     * so that this class links to no GT type.
     */
    private static final String[][] ERAS = {
        { "gregtech.api.recipe.RecipeMap", "io.github.igoforth.almanac.server.gregtech.rework.ReworkEra" }, };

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
        return adapter() != null;
    }

    @Override
    public void collect(Sink sink) throws Exception {
        String adapter = adapter();
        if (adapter == null) throw new IllegalStateException("no GT API era is present");
        ((Era) Class.forName(adapter).newInstance()).collect(sink);
    }

    /** The adapter class of the first era whose marker is loadable, or {@code null}. */
    private static String adapter() {
        for (String[] era : ERAS) {
            try {
                Class.forName(era[0], false, GregtechMaps.class.getClassLoader());
                return era[1];
            } catch (ClassNotFoundException absent) {
                // try the next era
            }
        }
        return null;
    }
}
