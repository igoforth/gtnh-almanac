package io.github.igoforth.almanac.client;

import java.util.Collections;
import java.util.List;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiMainMenu;
import net.minecraft.client.gui.inventory.GuiInventory;
import net.minecraft.client.multiplayer.GuiConnecting;
import net.minecraft.client.multiplayer.ServerData;

import codechicken.nei.ItemList;
import codechicken.nei.NEIClientConfig;
import codechicken.nei.recipe.GuiCraftingRecipe;
import cpw.mods.fml.client.FMLClientHandler;
import cpw.mods.fml.common.FMLCommonHandler;
import cpw.mods.fml.common.eventhandler.SubscribeEvent;
import cpw.mods.fml.common.gameevent.TickEvent;
import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * Drives a client started only to export (DESIGN §11.4, §12.2), ported from alu's {@code ExportClient}. It joins
 * {@code -Dalmanac.join} from the title screen, because the game's own {@code --server} argument trips over Forge
 * in this version. Once in the world it waits until NEI is ready: {@code NEIClientConfig.isLoaded()},
 * {@code ItemList.loadFinished}, a recipe page count unchanged for 600 ticks and at least 1200 ticks in the world.
 * Then it writes {@code ready}, runs the client collectors on a worker thread, writes {@code run.json} and
 * {@code done}, and closes the game, with a watchdog that halts the JVM 90 s later if the close hangs.
 */
public final class ClientDriver {

    private static final int FIRST_JOIN_TICK = 100;
    private static final int JOIN_SPACING = 600;
    private static final int JOIN_ATTEMPTS = 5;
    /** A handshake still connecting this long after the last attempt has hung. */
    private static final int CONNECT_HANG = 4200;
    private static final int PAGES_STABLE = 600;
    private static final int IN_WORLD = 1200;
    /** Ticks in the world after which an NEI that is still not ready ends the run as failed (30 min). */
    private static final int READY_LIMIT = 36000;
    private static final long WATCHDOG_MS = 90000L;

    private final Run run;
    private final String join;
    private int ticks;
    private int joinAttempts;
    private int nextJoinAt = FIRST_JOIN_TICK;
    private int inWorldSince = -1;
    private int pagesSeen = -1;
    private int pagesStableSince;
    private int lastReport;
    private boolean inventoryOpened;
    private boolean started;

    private ClientDriver(Run run, String join) {
        this.run = run;
        this.join = join;
    }

    /** Registers the driver; called by name from {@code AlmanacMod} so that a server never loads this class. */
    public static void install(Run run) {
        String join = System.getProperty("almanac.join");
        if (join == null || join.isEmpty()) {
            Run.LOG.error("almanac: almanac.out is set but almanac.join is not; the client will not join a server");
        }
        FMLCommonHandler.instance().bus().register(new ClientDriver(run, join));
        Run.LOG.info("almanac: client export to {}, joining {}", run.out(), join);
    }

    @SubscribeEvent
    public void tick(TickEvent.ClientTickEvent event) {
        if (event.phase != TickEvent.Phase.END || started) return;
        ticks++;
        Minecraft mc = Minecraft.getMinecraft();
        if (mc.theWorld == null || mc.thePlayer == null) {
            inWorldSince = -1;
            joinIfIdle(mc);
            return;
        }
        if (inWorldSince < 0) {
            inWorldSince = ticks;
            pagesSeen = -1;
            Run.LOG.info("almanac: in the world after {} ticks; waiting for NEI", Integer.valueOf(ticks));
        }
        if (ticks % 20 != 0) return;
        // NEI reads items and recipe pages in the background after the world is there, and has no single "done"
        // flag for the pages, so the page count has to stop changing for a while.
        int pages = GuiCraftingRecipe.craftinghandlers.size() + GuiCraftingRecipe.serialCraftingHandlers.size();
        if (pages != pagesSeen) {
            pagesSeen = pages;
            pagesStableSince = ticks;
        }
        boolean loaded = NEIClientConfig.isLoaded();
        boolean listed = ItemList.loadFinished;
        if (ticks - lastReport >= 1200) {
            lastReport = ticks;
            Run.LOG.info(
                "almanac: waiting for NEI: loaded {}, item list {}, {} pages stable for {} ticks, {} ticks in the world",
                Boolean.valueOf(loaded),
                Boolean.valueOf(listed),
                Integer.valueOf(pages),
                Integer.valueOf(ticks - pagesStableSince),
                Integer.valueOf(ticks - inWorldSince));
        }
        // NEI before 2.7.0 builds its item list when the first container screen opens, not when its plugins are loaded.
        if (loaded && !listed && !inventoryOpened && ticks - pagesStableSince >= PAGES_STABLE) {
            inventoryOpened = true;
            Run.LOG.info("almanac: opening the inventory so that NEI builds its item list");
            mc.displayGuiScreen(new GuiInventory(mc.thePlayer));
            mc.displayGuiScreen(null);
        }
        if (!loaded || !listed || pages == 0 || ticks - pagesStableSince < PAGES_STABLE || ticks - inWorldSince < IN_WORLD) {
            if (ticks - inWorldSince > READY_LIMIT) {
                abort(mc, "NEI was not ready after " + (READY_LIMIT / 1200) + " min in the world: loaded " + loaded
                    + ", item list finished " + listed + ", " + pages + " pages, stable for "
                    + (ticks - pagesStableSince) + " ticks");
            }
            return;
        }
        started = true;
        Run.LOG.info("almanac: NEI is ready with {} pages and {} listed stacks", Integer.valueOf(pages),
            Integer.valueOf(ItemList.items.size()));
        export(mc, true);
    }

    private void joinIfIdle(Minecraft mc) {
        if (join == null || join.isEmpty()) return;
        if (joinAttempts > 0 && mc.currentScreen instanceof GuiConnecting && ticks > nextJoinAt + CONNECT_HANG) {
            abort(mc, "still not in the world " + (CONNECT_HANG / 20) + " s after joining " + join);
            return;
        }
        // The pack has a title screen of its own, so "not busy connecting" is the test rather than a screen class.
        boolean idle = mc.currentScreen != null && !(mc.currentScreen instanceof GuiConnecting);
        if (!idle || ticks < nextJoinAt) return;
        if (++joinAttempts > JOIN_ATTEMPTS) {
            abort(mc, "could not join " + join + " after " + JOIN_ATTEMPTS + " attempts");
            return;
        }
        nextJoinAt = ticks + JOIN_SPACING;
        Run.LOG.info("almanac: joining {} (attempt {})", join, Integer.valueOf(joinAttempts));
        // What the multiplayer screen does before it connects; without it Forge has nowhere to keep what the
        // server says about itself.
        FMLClientHandler.instance().setupServerList();
        FMLClientHandler.instance().connectToServer(new GuiMainMenu(), new ServerData("almanac", join));
    }

    /** Ends a run that never got to its collectors: run.json says failed, then done, then the game closes. */
    private void abort(Minecraft mc, String reason) {
        started = true;
        run.fail(reason);
        export(mc, false);
    }

    /** Writes {@code ready} and runs the collectors (none when {@code collect} is false) on a worker thread. */
    private void export(final Minecraft mc, boolean collect) {
        String expected = System.getProperty("almanac.lang", "en_US");
        String actual = language(mc);
        // The language names the per-language files, so it is settled before the collectors are made.
        run.lang(actual == null ? expected : actual);
        if (actual != null && !actual.equals(expected)) {
            run.fail("the game runs in " + actual + " but almanac.lang is " + expected
                + "; options.txt must say lang:" + expected);
        }
        final ClientCollectors set = collect ? new ClientCollectors(run) : null;
        final List<Collector> collectors = set == null ? Collections.<Collector>emptyList() : set.list;
        try {
            run.marker("ready");
        } catch (Throwable t) {
            Run.LOG.error("almanac: cannot write {}/ready", run.out(), t);
        }
        Thread worker = new Thread(new Runnable() {

            @Override
            public void run() {
                try {
                    ClientDriver.this.run.side(Side.CLIENT, collectors, set == null ? null : set::finish);
                } catch (Throwable t) {
                    Run.LOG.error("almanac: the client run stopped", t);
                }
                close(mc);
            }
        }, "gtnhalmanac-client");
        worker.setDaemon(false);
        worker.start();
    }

    private static String language(Minecraft mc) {
        try {
            return mc.getLanguageManager().getCurrentLanguage().getLanguageCode();
        } catch (Throwable t) {
            Run.LOG.error("almanac: cannot read the game's language", t);
            return null;
        }
    }

    /** Asks the game to close and, should a hung client thread never get there, halts the JVM 90 s later. */
    private static void close(Minecraft mc) {
        Thread watchdog = new Thread(new Runnable() {

            @Override
            public void run() {
                try {
                    Thread.sleep(WATCHDOG_MS);
                } catch (InterruptedException ignored) {
                    return;
                }
                Run.LOG.error("almanac: the game did not close within 90 s of the export; halting");
                FMLCommonHandler.instance().exitJava(0, true);
            }
        }, "gtnhalmanac-watchdog");
        watchdog.setDaemon(true);
        watchdog.start();
        Run.LOG.info("almanac: client export finished; closing the game");
        mc.shutdown();
    }
}
