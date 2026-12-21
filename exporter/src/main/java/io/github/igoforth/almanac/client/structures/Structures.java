package io.github.igoforth.almanac.client.structures;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeoutException;

import codechicken.nei.recipe.GuiCraftingRecipe;
import codechicken.nei.recipe.ICraftingHandler;
import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.client.ClientThread;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.LimitReached;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * {@code structures} ({@code StructureRecord}): every multiblock controller on BlockRenderer6343's GregTech NEI
 * page, built at every tier up to its tier count (at most 16) in a throwaway world the way the preview builds it
 * ({@link Construction}), and read back as a box of blocks. Ported from alu's {@code StructureExport}. Tiers that
 * build equal structures share one record. A palette entry is a block as placed (its block registry name and
 * world meta) plus, when there is one, the item a player places to get it ({@code item}, from {@code getPickBlock}),
 * which is what tells GregTech's controller and hatches apart: they are all one block, and only the picked item
 * carries the machine's id.
 * <p>
 * Each controller is built on the client thread with 120 s to finish. The collector reads
 * {@code almanac.limit.structures} itself and checks it between controllers; without it the limit is 1200 s. A
 * controller that cannot be built costs only itself and is counted in the notes.
 */
public final class Structures implements Collector {

    private static final int JOB_SECONDS = 120;
    private static final double DEFAULT_LIMIT_SECONDS = 1200;
    private static final long SCAN_WAIT_MILLIS = 120000L;
    /** Failures logged with their stack trace; later ones get one line each. */
    private static final int TRACED = 5;

    private int traced;

    @Override
    public String id() {
        return "structures";
    }

    @Override
    public Side side() {
        return Side.CLIENT;
    }

    @Override
    public boolean present() {
        return loadable(Construction.API) && loadable(Construction.WORLD) && Construction.handlerClass() != null;
    }

    @Override
    public boolean limitedByRun() {
        return false;
    }

    @Override
    public void collect(Sink sink) throws Exception {
        long start = System.nanoTime();
        double configured = Run.limitSeconds(id());
        double limit = configured >= 0 ? configured : DEFAULT_LIMIT_SECONDS;
        long deadline = start + (long) (limit * 1e9);

        Class<?> handlerType = Construction.handlerClass();
        if (handlerType == null) throw new IllegalStateException("no BlockRenderer6343 GregTech handler class is present");
        final Object handler = registeredHandler(handlerType);
        if (handler == null) {
            throw new IllegalStateException("no " + handlerType.getName() + " among NEI's recipe pages");
        }
        Object listed = handlerType.getField("multiblocksList").get(null);
        if (!(listed instanceof List)) {
            throw new IllegalStateException(handlerType.getName() + ".multiblocksList is not a list");
        }
        List<Object> controllers = new ArrayList<Object>((List<?>) listed);
        // Static initialisers of BlockRenderer6343's classes belong on the client thread, where NEI runs them.
        final Construction construction = ClientThread.call(() -> new Construction(handler), JOB_SECONDS);
        boolean scanned = awaitTierScan(handlerType);
        Run.LOG.info("almanac: structures: {} multiblock controllers on BlockRenderer6343's GregTech page",
            Integer.valueOf(controllers.size()));

        Skips skipped = new Skips("controller");
        int done = 0, written = 0, stopped = 0, emptyTiers = 0, capped = 0, tierUnknown = 0, unsettled = 0;
        try {
            for (final Object prototype : controllers) {
                if (System.nanoTime() - deadline > 0) {
                    throw new LimitReached("stopped at its " + (configured >= 0 ? "" : "default ") + "time limit of "
                        + seconds(limit) + " s (almanac.limit." + id() + ") after " + done + " of " + controllers.size()
                        + " controllers");
                }
                done++;
                Construction.Outcome outcome;
                try {
                    outcome = ClientThread.call(() -> construction.controller(prototype), JOB_SECONDS);
                } catch (Throwable t) {
                    Throwable cause = Construction.unwrap(t);
                    Construction.rethrowFatal(cause);
                    failed(prototype, cause, skipped);
                    continue;
                }
                if (outcome.tierUnknown) tierUnknown++;
                if (outcome.capped) capped++;
                unsettled += outcome.unsettledTiers;
                if (outcome.stoppedAt > 0) {
                    stopped++;
                    log("almanac: structures: {} stopped at tier {}, keeping the tiers below it", outcome.label,
                        Integer.valueOf(outcome.stoppedAt), outcome.stopCause);
                }
                if (outcome.skip != null) {
                    Run.LOG.warn("almanac: structures: {} is left out: {}", outcome.label, outcome.skip);
                    skipped.add(outcome.skip);
                    continue;
                }
                emptyTiers += outcome.emptyTiers;
                for (Json.Obj record : outcome.records) sink.write(record);
                written++;
            }
        } finally {
            sink.note(controllers.size() + " multiblock controllers on BlockRenderer6343's GregTech page; " + written
                + " have structures");
            skipped.note(sink);
            if (stopped > 0) {
                sink.note(stopped + " controllers stopped at a tier above 1 that could not be built; their lower tiers are written");
            }
            if (emptyTiers > 0) sink.note(emptyTiers + " tiers built nothing and are left out");
            if (capped > 0) {
                sink.note(capped + " controllers have more than " + Construction.MOST_TIERS + " tiers; tiers above "
                    + Construction.MOST_TIERS + " are not built");
            }
            if (tierUnknown > 0) sink.note(tierUnknown + " controllers have no readable tier count and are built at tier 1 only");
            if (unsettled > 0) {
                sink.note(unsettled + " tiers were still placing blocks after " + Construction.ROUNDS
                    + " construction rounds and are written as they stood");
            }
            if (construction.unpicked > 0) {
                sink.note(construction.unpicked + " palette entries have no item form (no picked item); they carry"
                    + " only the block as placed");
            }
            if (construction.pickFailures > 0) {
                sink.note(construction.pickFailures + " getPickBlock calls threw; those blocks were named by getItem and"
                    + " getDamageValue instead");
            }
            if (!construction.updates.found()) {
                sink.note("GregTech's machine-update switch was not found; structures were built with machine updates on");
            }
            if (!construction.hasHatchChannel()) {
                sink.note("this GregTech has no hatch structure channel; hatch positions hold what is built without it");
            }
            if (!construction.tracksBounds()) {
                sink.note("BlockRenderer6343 does not track placed bounds; structures are read within "
                    + Construction.REACH + " blocks of the controller");
            }
            if (!scanned) {
                sink.note("BlockRenderer6343's tier scan had not finished after " + SCAN_WAIT_MILLIS / 1000
                    + " s; tier counts may be low");
            }
            Run.LOG.info("almanac: structures: {} of {} controllers have structures", Integer.valueOf(written),
                Integer.valueOf(controllers.size()));
        }
    }

    /** Counts and logs a controller whose job threw. */
    private void failed(Object prototype, Throwable cause, Skips skipped) {
        String label = prototype.getClass().getName();
        Throwable root = cause;
        String reason;
        if (cause instanceof Construction.Failure) {
            label = ((Construction.Failure) cause).controller;
            root = cause.getCause() == null ? cause : cause.getCause();
            reason = root instanceof Forms.Unrepresentable ? root.getMessage()
                : "a tier-1 build that threw " + root.getClass().getName();
        } else if (cause instanceof Forms.Unrepresentable) {
            reason = cause.getMessage();
        } else if (cause instanceof TimeoutException) {
            reason = "a build that took longer than " + JOB_SECONDS + " s on the client thread";
        } else {
            reason = "a reading that threw " + cause.getClass().getName();
        }
        skipped.add(reason);
        log("almanac: structures: {} could not be built: {}", label, reason, root);
    }

    /** Logs with the stack trace for the first few problems, then with one line each. */
    private void log(String message, Object subject, Object detail, Throwable t) {
        if (traced++ < TRACED) {
            Run.LOG.warn(message, subject, detail, t);
        } else {
            Run.LOG.warn(message + " ({})", subject, detail, String.valueOf(t));
        }
    }

    /** The GregTech multiblock page NEI has registered. */
    private static Object registeredHandler(Class<?> handlerType) {
        List<ICraftingHandler> pages = new ArrayList<ICraftingHandler>(GuiCraftingRecipe.craftinghandlers);
        pages.addAll(GuiCraftingRecipe.serialCraftingHandlers);
        for (ICraftingHandler page : pages) {
            if (handlerType.isInstance(page)) return page;
        }
        return null;
    }

    /**
     * Waits for BlockRenderer6343's background scan of tier counts, which ends by setting
     * {@code multiBlockComponents}; true when it has finished or this version has no such field.
     */
    private static boolean awaitTierScan(Class<?> handlerType) throws InterruptedException {
        Field result;
        try {
            result = handlerType.getDeclaredField("multiBlockComponents");
            result.setAccessible(true);
        } catch (NoSuchFieldException | RuntimeException absent) {
            return true;
        }
        long until = System.currentTimeMillis() + SCAN_WAIT_MILLIS;
        while (true) {
            try {
                if (result.get(null) != null) return true;
            } catch (IllegalAccessException e) {
                return true;
            }
            if (System.currentTimeMillis() > until) {
                Run.LOG.warn("almanac: structures: BlockRenderer6343's tier scan had not finished after {} s",
                    Long.valueOf(SCAN_WAIT_MILLIS / 1000));
                return false;
            }
            Thread.sleep(500);
        }
    }

    private static boolean loadable(String name) {
        try {
            Class.forName(name, false, Structures.class.getClassLoader());
            return true;
        } catch (ClassNotFoundException | LinkageError absent) {
            return false;
        }
    }

    private static String seconds(double value) {
        return value == Math.rint(value) ? Long.toString((long) value) : Double.toString(value);
    }
}
