package io.github.igoforth.almanac.client;

import java.util.Arrays;
import java.util.List;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.client.blocks.Blocks;
import io.github.igoforth.almanac.client.icons.FluidIcons;
import io.github.igoforth.almanac.client.icons.IconZip;
import io.github.igoforth.almanac.client.icons.Icons;
import io.github.igoforth.almanac.client.structures.Structures;
import io.github.igoforth.almanac.client.tooltips.Tooltips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;
import io.github.igoforth.almanac.server.Mods;

/**
 * The client collectors, in run order (DESIGN §3, §12.4): mods, nei-items, names, the NEI pages and recipes
 * (recipes first, then the pages that read produced), structures, blocks, tooltips, icons and fluid icons. The two
 * icon collectors share {@code icons.zip}; whichever of them runs last closes it, and {@link #finish()} closes it
 * once more before {@code run.json}, for a run where neither got to.
 */
final class ClientCollectors {

    final List<Collector> list;
    private final IconZip zip;

    ClientCollectors(Run run) {
        NeiPass pass = new NeiPass();
        zip = new IconZip(run.out());
        int size = Icons.configuredSize();
        list = Arrays.<Collector>asList(
            new Mods(Side.CLIENT),
            new NeiItems(),
            new Names(run.lang()),
            new NeiRecipes(pass),
            new NeiPages(pass),
            new Structures(),
            new Blocks(),
            new Tooltips(run.lang()),
            new Icons(zip, size, !run.wanted("fluid-icons")),
            new FluidIcons(zip, size));
    }

    /** Puts {@code icons.zip} in place if it is still open; it is idempotent, so a closed zip stays as it is. */
    void finish() {
        try {
            zip.close();
        } catch (java.io.IOException e) {
            throw new IllegalStateException("icons.zip could not be finished", e);
        }
    }
}
