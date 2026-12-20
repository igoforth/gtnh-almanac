package io.github.igoforth.almanac.server;

import cpw.mods.fml.common.Loader;
import cpw.mods.fml.common.ModContainer;
import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.run.Collector;

/** {@code mods} ({@code ModRecord}): {@code Loader.instance().getModList()}, on either side. */
public final class Mods implements Collector {

    private final Side side;

    public Mods(Side side) {
        this.side = side;
    }

    @Override
    public String id() {
        return "mods";
    }

    @Override
    public Side side() {
        return side;
    }

    @Override
    public boolean present() {
        return true;
    }

    @Override
    public void collect(Sink sink) {
        int unversioned = 0;
        for (ModContainer mod : Loader.instance().getModList()) {
            String version = mod.getVersion();
            if (version == null) unversioned++;
            sink.write(
                Json.obj()
                    .put("id", mod.getModId())
                    .put("name", mod.getName() == null ? "" : mod.getName())
                    .put("version", version == null ? "" : version));
        }
        if (unversioned > 0) sink.note(unversioned + " mods report no version; written as \"\"");
    }
}
