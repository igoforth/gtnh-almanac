package io.github.igoforth.almanac.server;

import java.util.Arrays;
import java.util.List;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.run.Collector;

/** The server collectors, in run order. */
public final class Collectors {

    private Collectors() {}

    public static List<Collector> all() {
        return Arrays.asList(
            new Mods(Side.SERVER),
            new Fluids(),
            new OreDict(),
            new GregtechMaps(),
            new Crafting(),
            new Smelting(),
            new Chisel(),
            new Veins(),
            new Thaumcraft(),
            new Bees(),
            new Ic2Crops(),
            new CropsNh(),
            new Mobs(),
            new Overclocks());
    }
}
