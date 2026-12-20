package io.github.igoforth.almanac.server;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidRegistry;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;

/** {@code fluids} ({@code FluidRecord}): every fluid in {@code FluidRegistry}, by name. */
public final class Fluids implements Collector {

    @Override
    public String id() {
        return "fluids";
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
        List<String> names = new ArrayList<String>(FluidRegistry.getRegisteredFluids().keySet());
        Collections.sort(names);
        Skips skipped = new Skips("fluid");
        int ownerless = 0;
        try {
            for (String name : names) {
                Fluid fluid = FluidRegistry.getFluid(name);
                Json.Obj record;
                try {
                    // Mods override these getters; one that throws costs only its own fluid.
                    record = Json.obj()
                        .put("name", fluid.getName())
                        .put("mod", owner(fluid))
                        .put("temperature", Integer.valueOf(fluid.getTemperature()))
                        .put("density", Integer.valueOf(fluid.getDensity()))
                        .put("viscosity", Integer.valueOf(fluid.getViscosity()))
                        .put("luminosity", Integer.valueOf(fluid.getLuminosity()))
                        .put("gaseous", Boolean.valueOf(fluid.isGaseous()))
                        .put("color", Integer.valueOf(fluid.getColor()))
                        .put("unlocalized", fluid.getUnlocalizedName());
                } catch (RuntimeException e) {
                    skipped.threw(e);
                    continue;
                }
                if (record.get("mod") == null) ownerless++;
                sink.write(record);
            }
        } finally {
            skipped.note(sink);
            if (ownerless > 0) sink.note(ownerless + " fluids have no registering mod in FluidRegistry; mod is null");
        }
    }

    /** The mod part of the fluid's default name ({@code "<modid>:<fluid>"}), or {@code null}. */
    private static String owner(Fluid fluid) {
        String qualified;
        try {
            qualified = FluidRegistry.getDefaultFluidName(fluid);
        } catch (IllegalStateException unregistered) {
            return null;
        }
        int colon = qualified == null ? -1 : qualified.indexOf(':');
        return colon > 0 ? qualified.substring(0, colon) : null;
    }
}
