package io.github.igoforth.almanac;

import cpw.mods.fml.common.FMLCommonHandler;
import cpw.mods.fml.common.Mod;
import cpw.mods.fml.common.event.FMLInitializationEvent;
import cpw.mods.fml.common.event.FMLPreInitializationEvent;
import cpw.mods.fml.common.event.FMLServerStartedEvent;
import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.run.Run;

/**
 * The gtnh-almanac exporter (DESIGN §12). It does nothing unless {@code -Dalmanac.out} is set. It adds no blocks,
 * items or network channels, and it accepts any remote version, so it never changes what the FML handshake
 * compares. A dedicated server runs the registry collectors; a client joins it and runs the view collectors.
 */
@Mod(
    modid = AlmanacMod.MODID,
    name = "gtnh-almanac exporter",
    version = Tags.VERSION,
    acceptedMinecraftVersions = "[1.7.10]",
    acceptableRemoteVersions = "*")
public final class AlmanacMod {

    public static final String MODID = "gtnhalmanac";

    private Run run;

    @Mod.EventHandler
    public void preInit(FMLPreInitializationEvent event) {
        run = Run.fromProperties(event.getSourceFile());
        if (run != null) Run.LOG.info("almanac: export run configured, output {}", System.getProperty("almanac.out"));
    }

    /** On a client, installs the export driver; it is named in a string so that a server never loads client code. */
    @Mod.EventHandler
    public void init(FMLInitializationEvent event) {
        if (run == null || FMLCommonHandler.instance().getSide() != Side.CLIENT) return;
        try {
            Class.forName("io.github.igoforth.almanac.client.ClientDriver").getMethod("install", Run.class)
                .invoke(null, run);
        } catch (Throwable t) {
            Run.LOG.error("almanac: cannot install the client export driver; no client export will run", t);
        }
    }

    @Mod.EventHandler
    public void serverStarted(FMLServerStartedEvent event) {
        if (run != null && FMLCommonHandler.instance().getSide() == Side.SERVER) run.serverStarted();
    }
}
