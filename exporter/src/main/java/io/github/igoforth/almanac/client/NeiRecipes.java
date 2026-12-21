package io.github.igoforth.almanac.client;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.run.Collector;

/**
 * {@code nei-recipes} ({@code NeiRecipeRecord}): what every NEI page draws, read by {@link NeiPass}. Its
 * {@code almanac.limit.nei-recipes} is the per-item budget of each page that cannot load all of its recipes at
 * once (alu's 480 s by default), not a bound on the whole collector.
 */
final class NeiRecipes implements Collector {

    private final NeiPass pass;

    NeiRecipes(NeiPass pass) {
        this.pass = pass;
    }

    @Override
    public String id() {
        return "nei-recipes";
    }

    @Override
    public Side side() {
        return Side.CLIENT;
    }

    @Override
    public boolean present() {
        return true;
    }

    @Override
    public boolean limitedByRun() {
        return false;
    }

    @Override
    public void collect(Sink sink) {
        try {
            pass.read(sink);
        } finally {
            pass.notes(sink);
        }
    }
}
