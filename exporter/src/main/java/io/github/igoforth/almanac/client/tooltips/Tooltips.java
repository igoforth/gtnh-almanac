package io.github.igoforth.almanac.client.tooltips;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

import net.minecraft.client.Minecraft;

import cpw.mods.fml.common.Loader;
import cpw.mods.fml.common.ModContainer;
import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.client.ClientThread;
import io.github.igoforth.almanac.client.NeiList;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * {@code tooltips} ({@code TooltipRecord}), written as {@code tooltips.<lang>.jsonl.gz}: what a player reads when the
 * mouse rests on an item in the open inventory, for every stack of NEI's item list in list order. Each record holds
 * the body under the name with no key held, and the bodies with Shift and with Ctrl held where they say something
 * new. A stack with no body in any view gets no record. Ported from alu's {@code TooltipExport} (DESIGN §12.4,
 * {@code docs/PACKDATA.en.md} "Item tooltips" in alu).
 * <p>
 * A tooltip is not stored text: the item's code, listeners of Forge's tooltip event and NEI's handlers each add to it
 * when it is shown, and ChromaticTooltips, where installed, lays the result out in sections and decides which show
 * with which key held. {@link Hover} puts the game in the state of a player hovering the stack and {@link Capture}
 * reads the tooltip back on the client thread, in batches.
 * <p>
 * The checks that tell a real capture from a broken one:
 * <ul>
 * <li>the faked keys must read as held to the game before any keyed view is read, or the collector ends
 * {@code partial};</li>
 * <li>an installed ChromaticTooltips whose API does not link makes the collector read the plain lists and end
 * {@code partial};</li>
 * <li>a stack whose reading throws gets no record and is counted, and {@value #FAILED_IN_A_ROW} failures in a row
 * stop the collector;</li>
 * <li>the item's own tooltip code is run once more to hear about throws the game swallows;</li>
 * <li>a sample of {@value #CHECKED} stacks is read again one game tick apart, as a player's mouse moves, and
 * compared, to catch mods that renew their state only on a new tick.</li>
 * </ul>
 */
public final class Tooltips implements Collector {

    /** The most stacks read in one visit to the client thread. */
    private static final int BATCH = 256;
    /** The client-thread time after which a visit stops and lets the game run a tick. */
    private static final long BATCH_BUDGET_NANOS = 1000000000L;
    private static final int BATCH_SECONDS = 300;
    private static final int SETUP_SECONDS = 60;
    /** Time for NEI to set up its handlers for the screen just opened. */
    private static final long SETTLE_MS = 1500L;
    private static final long SLOW_NANOS = 1000000000L;
    /** How many problems of each kind are logged with their stack; the rest are only counted. */
    private static final int LOGGED = 20;
    private static final int FAILED_IN_A_ROW = 1000;
    private static final int CHECKED = 300;
    private static final int CHECK_TRIES = 400;
    private static final int CHECK_EXAMPLES = 5;
    private static final int DRAWN_KINDS = 8;

    private final String lang;

    public Tooltips(String lang) {
        this.lang = lang;
    }

    @Override
    public String id() {
        return "tooltips";
    }

    @Override
    public Side side() {
        return Side.CLIENT;
    }

    /** Vanilla tooltips always exist; ChromaticTooltips is optional and decided in {@link #collect}. */
    @Override
    public boolean present() {
        return true;
    }

    @Override
    public String file() {
        return id() + "." + lang;
    }

    @Override
    public void collect(Sink sink) throws Exception {
        long start = System.nanoTime();
        double limit = Run.limitSeconds(id());
        long deadline = limit < 0 ? Long.MAX_VALUE : start + (long) (limit * 1e9);
        final NeiList list = NeiList.read();
        for (String note : list.notes()) sink.note(note);
        List<String> shortfalls = new ArrayList<String>();
        Layout layout = source(sink, shortfalls);
        final Hover hover = new Hover();
        final Capture capture = new Capture(hover, layout);
        if (capture.guideProblem != null) sink.note(capture.guideProblem);
        Pass pass = new Pass();
        String checked = null;
        try {
            String keysFail = onClient(capture, list, new Callable<String>() {

                @Override
                public String call() {
                    hover.open();
                    return hover.keysFail();
                }
            }, SETUP_SECONDS, "opening the inventory");
            final boolean keys = keysFail == null;
            if (!keys) {
                Run.LOG.error("almanac: tooltips cannot hold Shift or Ctrl here: {}; reading plain bodies only", keysFail);
                sink.note("Shift and Ctrl cannot be held in this client (" + keysFail + "), so no record has shift or "
                    + "ctrl");
                shortfalls.add("Shift and Ctrl could not be held");
            }
            Thread.sleep(SETTLE_MS);
            Map<Integer, Sampled> sampled = pass.run(sink, list, capture, keys);
            checked = check(capture, list, sampled, keys, deadline);
        } finally {
            try {
                onClient(capture, list, new Callable<Void>() {

                    @Override
                    public Void call() {
                        hover.close();
                        return null;
                    }
                }, SETUP_SECONDS, "closing the inventory");
            } catch (Exception e) {
                Run.LOG.error("almanac: tooltips cannot put the screen, keys and mouse back", e);
                sink.note("could not put the screen, keys and mouse back: " + e);
            }
            pass.note(sink);
            if (checked != null) sink.note(checked);
        }
        if (!shortfalls.isEmpty()) throw new IllegalStateException(String.join("; ", shortfalls));
    }

    /**
     * ChromaticTooltips when it is installed and links, otherwise {@code null} for the game's and NEI's lists. Notes
     * which, with versions; an installed mod that does not link is a shortfall.
     */
    private static Layout source(Sink sink, List<String> shortfalls) {
        if (!Loader.isModLoaded(Layout.MOD_ID)) {
            sink.note("read from the lists the game and NEI build; ChromaticTooltips is not installed");
            return null;
        }
        String version = "ChromaticTooltips " + version(Layout.MOD_ID) + (Loader.isModLoaded(Layout.COMPAT_MOD_ID)
            ? " with chromatictooltipscompat " + version(Layout.COMPAT_MOD_ID)
            : " without chromatictooltipscompat");
        try {
            Layout layout = new Layout();
            sink.note("read through " + version);
            return layout;
        } catch (Throwable t) {
            Capture.rethrowFatal(t);
            Run.LOG.error("almanac: tooltips: {} is installed but not as this exporter reads it; reading the lists the "
                + "game and NEI build instead", version, t);
            sink.note("read from the lists the game and NEI build, because " + version
                + " is installed but its API is not the one this exporter reads (" + t + ")");
            shortfalls.add("ChromaticTooltips is installed but could not be read");
            return null;
        }
    }

    private static String version(String modId) {
        ModContainer mod = Loader.instance().getIndexedModList().get(modId);
        return mod == null ? "(unknown version)" : mod.getVersion();
    }

    /** One stack on its way through the pass: its place in the list and its item form. */
    private static final class Pending {

        final int at;
        final NeiList.Entry entry;
        final Json.Obj item;

        Pending(int at, NeiList.Entry entry, Json.Obj item) {
            this.at = at;
            this.entry = entry;
            this.item = item;
        }
    }

    /** A stack of the second-reading sample and what the pass wrote for it ({@code "null"} for no record). */
    private static final class Sampled {

        final Pending pending;
        final String fast;

        Sampled(Pending pending, String fast) {
            this.pending = pending;
            this.fast = fast;
        }
    }

    /** The main pass over NEI's list, and what it counts for the notes. */
    private static final class Pass {

        final Skips skipped = new Skips("item");
        final Map<String, Integer> drawn = new TreeMap<String, Integer>();
        int ownFaults;
        int slow;
        int failedLogged;
        int faultsLogged;
        int slowLogged;
        int failedInARow;
        Throwable firstInARow;

        /** Reads every stack and writes its record; returns the sampled stacks for {@link #check}. */
        Map<Integer, Sampled> run(Sink sink, NeiList list, final Capture capture, final boolean keys)
            throws Exception {
            List<NeiList.Entry> entries = list.entries;
            Set<Integer> sample = checkPositions(entries.size());
            Map<Integer, Sampled> sampled = new HashMap<Integer, Sampled>();
            List<Pending> pending = new ArrayList<Pending>();
            int next = 0, read = 0;
            long started = System.nanoTime(), logged = started;
            while (true) {
                while (pending.size() < BATCH && next < entries.size()) {
                    int at = next++;
                    NeiList.Entry entry = entries.get(at);
                    try {
                        pending.add(new Pending(at, entry, Forms.stack(entry.stack)));
                    } catch (Forms.Unrepresentable e) {
                        skipped.add(e.getMessage());
                    } catch (RuntimeException e) {
                        Capture.rethrowFatal(e);
                        skipped.threw(e);
                    }
                }
                if (pending.isEmpty()) break;
                final List<NeiList.Entry> job = new ArrayList<NeiList.Entry>(pending.size());
                for (Pending p : pending) job.add(p.entry);
                Capture.Batch batch = onClient(capture, list, new Callable<Capture.Batch>() {

                    @Override
                    public Capture.Batch call() {
                        return capture.read(job, keys, true, BATCH_BUDGET_NANOS);
                    }
                }, BATCH_SECONDS, "a batch of tooltips");
                int n = batch.readings.size();
                if (n == 0) throw new IllegalStateException("a visit to the client thread read no tooltip");
                for (Map.Entry<String, Integer> e : batch.drawn.entrySet()) {
                    Integer had = drawn.get(e.getKey());
                    drawn.put(e.getKey(), Integer.valueOf((had == null ? 0 : had.intValue()) + e.getValue().intValue()));
                }
                for (int k = 0; k < n; k++) {
                    Pending p = pending.get(k);
                    String fast = take(sink, p, batch.readings.get(k));
                    if (fast != null && sample.contains(Integer.valueOf(p.at))) {
                        sampled.put(Integer.valueOf(p.at), new Sampled(p, fast));
                    }
                }
                pending.subList(0, n).clear();
                read += n;
                long now = System.nanoTime();
                if (now - logged >= 5000000000L) {
                    logged = now;
                    Run.LOG.info("almanac: tooltips {} of {} stacks read in {} s", Integer.valueOf(read),
                        Integer.valueOf(entries.size()), Long.valueOf((now - started) / 1000000000L));
                }
            }
            return sampled;
        }

        /**
         * Writes the record of one reading, or counts why there is none.
         *
         * @return the record as written ({@code "null"} for none), or {@code null} when the reading failed
         */
        private String take(Sink sink, Pending p, Capture.Reading r) {
            if (r.failure != null) {
                if (failedInARow++ == 0) firstInARow = r.failure;
                skipped.add("a tooltip that threw " + r.failure.getClass().getName() + " with " + r.failedView);
                if (failedLogged < LOGGED) {
                    failedLogged++;
                    Run.LOG.warn("almanac: tooltips: {} (NEI index {}) threw with {}; it gets no record", key(p.entry),
                        Integer.valueOf(p.entry.index), r.failedView, r.failure);
                }
                if (failedInARow >= FAILED_IN_A_ROW) {
                    throw new IllegalStateException("the last " + FAILED_IN_A_ROW
                        + " tooltips in a row could not be read, so the capture itself is broken", firstInARow);
                }
                return null;
            }
            failedInARow = 0;
            firstInARow = null;
            if (r.ownFault != null) {
                ownFaults++;
                if (faultsLogged < LOGGED) {
                    faultsLogged++;
                    Run.LOG.warn("almanac: tooltips: the tooltip code of {} (NEI index {}) throws; its record keeps the "
                        + "lines the game shows", key(p.entry), Integer.valueOf(p.entry.index), r.ownFault);
                }
            }
            if (r.nanos > SLOW_NANOS) {
                slow++;
                if (slowLogged < LOGGED) {
                    slowLogged++;
                    Run.LOG.warn("almanac: tooltips: {} (NEI index {}) took {} ms to read", key(p.entry),
                        Integer.valueOf(p.entry.index), Long.valueOf(r.nanos / 1000000L));
                }
            }
            Json.Obj record = TooltipText.record(p.item, r.plain, r.shift, r.ctrl);
            if (record == null) {
                skipped.add("an empty tooltip body");
            } else {
                sink.write(record);
            }
            return String.valueOf(record);
        }

        void note(Sink sink) {
            skipped.note(sink);
            if (ownFaults > 0) {
                sink.note("the tooltip code of " + ownFaults + " items throws; their records keep the lines the game "
                    + "shows, built before the throw");
            }
            if (slow > 0) sink.note(slow + " items took over 1 s each to read");
            if (!drawn.isEmpty()) sink.note("left out " + drawnSummary(drawn));
        }
    }

    /** {@code "N drawn tooltip parts that have no text: A 12, B 3"}, the most frequent kinds first. */
    private static String drawnSummary(Map<String, Integer> drawn) {
        List<Map.Entry<String, Integer>> kinds = new ArrayList<Map.Entry<String, Integer>>(drawn.entrySet());
        Collections.sort(kinds, (a, b) -> b.getValue().compareTo(a.getValue()));
        int total = 0;
        StringBuilder which = new StringBuilder();
        for (int i = 0; i < kinds.size(); i++) {
            Map.Entry<String, Integer> kind = kinds.get(i);
            total += kind.getValue().intValue();
            if (i < DRAWN_KINDS) which.append(i == 0 ? "" : ", ").append(kind.getKey()).append(' ').append(kind.getValue());
        }
        if (kinds.size() > DRAWN_KINDS) which.append(", and ").append(kinds.size() - DRAWN_KINDS).append(" more kinds");
        return total + " drawn tooltip parts that have no text: " + which;
    }

    /** The list positions read a second time: spread over the whole list, and not in step with the batches. */
    private static Set<Integer> checkPositions(int total) {
        Set<Integer> positions = new LinkedHashSet<Integer>();
        for (int k = 0; k < CHECKED; k++) {
            int at = (int) ((k * (long) total) / CHECKED) + k % 7;
            if (at < total) positions.add(Integer.valueOf(at));
        }
        return positions;
    }

    /**
     * Reads the sampled stacks a second time the slow way, one stack per game tick as a player's mouse moves, and
     * counts those that come out differently from the pass. Mods keep state from one tick to the next, and the pass
     * reads hundreds of stacks within one tick; this is how a new case of that gets noticed.
     *
     * @return the note, or {@code null} when nothing was sampled
     */
    private static String check(final Capture capture, NeiList list, Map<Integer, Sampled> sampled, final boolean keys,
        long deadline) throws Exception {
        if (sampled.isEmpty()) return null;
        final AtomicInteger lastTick = new AtomicInteger(Integer.MIN_VALUE);
        int read = 0, different = 0;
        boolean cut = false;
        for (Integer at : checkPositions(list.entries.size())) {
            Sampled s = sampled.get(at);
            if (s == null) continue;
            if (deadline != Long.MAX_VALUE && System.nanoTime() - deadline > 0) {
                cut = true;
                break;
            }
            final List<NeiList.Entry> one = Collections.singletonList(s.pending.entry);
            Capture.Reading slow = null;
            for (int tries = 0; slow == null && tries < CHECK_TRIES; tries++) {
                slow = onClient(capture, list, new Callable<Capture.Reading>() {

                    @Override
                    public Capture.Reading call() {
                        Minecraft mc = Minecraft.getMinecraft();
                        int before = lastTick.get();
                        int now = mc.thePlayer == null ? before + 1 : mc.thePlayer.ticksExisted;
                        if (now == before) return null;
                        lastTick.set(now);
                        return capture.read(one, keys, false, BATCH_BUDGET_NANOS).readings.get(0);
                    }
                }, SETUP_SECONDS, "a tooltip read a second time");
                if (slow == null) Thread.sleep(15L);
            }
            if (slow == null || slow.failure != null) continue;
            read++;
            String careful = String.valueOf(TooltipText.record(s.pending.item, slow.plain, slow.shift, slow.ctrl));
            if (careful.equals(s.fast)) continue;
            if (different++ < CHECK_EXAMPLES) {
                Run.LOG.warn("almanac: tooltips: {} (NEI index {}) reads differently one tick apart: {} in the pass, {} "
                    + "alone", key(s.pending.entry), Integer.valueOf(s.pending.entry.index), s.fast, careful);
            }
        }
        if (different > 0) {
            Run.LOG.warn("almanac: tooltips: {} of {} stacks read a second time came out differently",
                Integer.valueOf(different), Integer.valueOf(read));
        }
        return "read " + read + " sampled tooltips a second time, one game tick apart as a player's mouse moves: "
            + different + " came out differently" + (cut ? " (stopped at the time limit)" : "");
    }

    /** Runs {@code job} on the client thread; a hang names the stack the client thread was reading. */
    private static <T> T onClient(Capture capture, NeiList list, Callable<T> job, int seconds, String what)
        throws Exception {
        try {
            return ClientThread.call(job, seconds);
        } catch (TimeoutException e) {
            int at = capture.current;
            String where = "";
            if (at >= 0) {
                where = "; it was reading NEI index " + at;
                for (NeiList.Entry entry : list.entries) {
                    if (entry.index == at) where += " (" + key(entry) + ")";
                }
            }
            throw new IllegalStateException("the client thread did not finish " + what + " within " + seconds + " s"
                + where, e);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause() == null ? e : e.getCause();
            Capture.rethrowFatal(cause);
            if (cause instanceof Exception) throw (Exception) cause;
            if (cause instanceof Error) throw (Error) cause;
            throw e;
        }
    }

    private static String key(NeiList.Entry entry) {
        try {
            return Forms.itemKey(entry.stack);
        } catch (RuntimeException e) {
            return "a stack whose key cannot be read";
        }
    }
}
