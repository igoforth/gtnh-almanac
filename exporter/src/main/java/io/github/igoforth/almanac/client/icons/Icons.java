package io.github.igoforth.almanac.client.icons;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;

import net.minecraft.item.ItemStack;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.client.NeiList;
import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * {@code icons} ({@code IconRecord}): one record per stack of NEI's item list, in its order, naming the PNG of the
 * stack as an inventory slot shows it ({@code {"item", "png"}}) or the gap it is ({@code {"item", "gap"}}). The
 * PNGs go into the shared {@link IconZip}. Cells are {@code almanac.icons.size} pixels (DESIGN §5.4, §12.4).
 * <p>
 * Drawing is alu's (black and white renders, alpha recovered, a batch per visit to the client thread) with the
 * oracle's GL hygiene ({@link Renderer}). A render that is blank or the missing texture is a gap, decided before any
 * fix ({@link Gaps}); a draw that threw is {@code error}. A usable render then gets the oracle's two fixes:
 * <ul>
 * <li>a GregTech item that came out grey gets its material colour multiplied in, when that colour is a hue
 * ({@link Pixels#tint});</li>
 * <li>a filled cell or capsule that drew only its contents, leaving at least a quarter of its empty container
 * uncovered, is laid over that empty container ({@link Pixels#over}). A render that already shows its container
 * stays as drawn.</li>
 * </ul>
 * A stack that asks for any meta (32767) is drawn as meta 0, as NEI draws it; its record keeps 32767.
 */
public final class Icons implements Collector {

    public static final int DEFAULT_SIZE = 32;
    static final int MIN_SIZE = 8;
    static final int MAX_SIZE = 512;
    /** How long the client thread may take for one batch (alu's 180 s). */
    static final int BATCH_SECONDS = 180;
    static final int RELEASE_SECONDS = 60;
    /** A render leaving at least this share of its empty container uncovered drew only the contents. */
    static final double BARE_BASE = 0.25;

    private final IconZip zip;
    private final int size;
    private final boolean closesZip;

    /** @param closesZip whether this collector finishes the zip; false when {@code fluid-icons} runs after it */
    public Icons(IconZip zip, int size, boolean closesZip) {
        this.zip = zip;
        this.size = size;
        this.closesZip = closesZip;
    }

    @Override
    public String id() {
        return "icons";
    }

    @Override
    public Side side() {
        return Side.CLIENT;
    }

    @Override
    public boolean present() {
        return true;
    }

    /**
     * {@code almanac.icons.size}, {@value #DEFAULT_SIZE} when unset. A value that is not a whole number is logged and
     * returned as 0, so the icon collectors fail with a note naming the property.
     */
    public static int configuredSize() {
        String value = System.getProperty("almanac.icons.size");
        if (value == null || value.trim().isEmpty()) return DEFAULT_SIZE;
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            Run.LOG.error("almanac: almanac.icons.size={} is not a whole number of pixels", value);
            return 0;
        }
    }

    static void checkSize(int size) {
        if (size < MIN_SIZE || size > MAX_SIZE) {
            throw new IllegalArgumentException(
                "almanac.icons.size must be " + MIN_SIZE + " to " + MAX_SIZE + " px; got " + size);
        }
    }

    @Override
    public void collect(Sink sink) throws Exception {
        NeiList list = null;
        Renderer renderer = null;
        Tally tally = null;
        Skips skipped = new Skips("stack");
        Map<String, int[]> bases = new HashMap<String, int[]>();
        Map<String, String> unusableBases = new LinkedHashMap<String, String>();
        int tinted = 0, composited = 0, uninspected = 0;
        boolean drew = false;
        boolean finished = false;
        try {
            checkSize(size);
            list = NeiList.read();
            List<NeiList.Entry> entries = list.entries;
            renderer = new Renderer(size, true);
            final Renderer target = renderer;
            Layout layout = renderer.layout;
            tally = new Tally(id(), "stacks", size, entries.size());
            Run.LOG.info("almanac: icons: drawing {} stacks at {} px, {} per batch", Integer.valueOf(entries.size()),
                Integer.valueOf(size), Integer.valueOf(layout.capacity));
            // Records wait here until enough stacks were drawn to tell whether drawing works at all.
            List<Json.Obj> held = new ArrayList<Json.Obj>();
            for (int first = 0; first < entries.size(); first += layout.capacity) {
                int end = Math.min(entries.size(), first + layout.capacity);
                List<Json.Obj> forms = new ArrayList<Json.Obj>(end - first);
                List<ItemStack> renders = new ArrayList<ItemStack>(end - first);
                for (int i = first; i < end; i++) {
                    ItemStack stack = entries.get(i).stack;
                    try {
                        Json.Obj form = Forms.stack(stack);
                        ItemStack render = stack.copy();
                        render.stackSize = 1;
                        if (Forms.meta(stack) == Forms.MAX_META) render.setItemDamage(0);
                        forms.add(form);
                        renders.add(render);
                    } catch (Forms.Unrepresentable e) {
                        skipped.add(e.getMessage());
                    } catch (Throwable t) {
                        ClientJobs.fatal(t);
                        skipped.threw(t);
                    }
                }
                if (renders.isEmpty()) continue;
                final ItemStack[] stacks = renders.toArray(new ItemStack[0]);
                final Set<String> known = new HashSet<String>(bases.keySet());
                drew = true;
                ItemBatch batch = ClientJobs.call(new Callable<ItemBatch>() {

                    @Override
                    public ItemBatch call() {
                        return ItemBatch.draw(target, stacks, known);
                    }
                }, BATCH_SECONDS, "a batch of " + stacks.length + " icons");
                uninspected += batch.uninspected;
                bases.putAll(batch.bases);
                for (Map.Entry<String, String> trouble : batch.unusable.entrySet()) {
                    if (unusableBases.containsKey(trouble.getKey())) continue;
                    unusableBases.put(trouble.getKey(), trouble.getValue());
                    Run.LOG.warn("almanac: icons: the empty container {} cannot serve as a base: {}",
                        describeBase(trouble.getKey()), trouble.getValue());
                }

                List<Json.Obj> records = new ArrayList<Json.Obj>(stacks.length);
                for (int k = 0; k < stacks.length; k++) {
                    Json.Obj form = forms.get(k);
                    Json.Obj record = Json.obj().put("item", form);
                    Renderer.Problem problem = batch.drawn.problems[k];
                    if (problem != null) {
                        tally.failed(subject(form), problem);
                        records.add(record.put("gap", Gaps.ERROR));
                        continue;
                    }
                    int[] argb = Matte.cell(batch.drawn.pixels, layout, k);
                    String gap = Gaps.classify(argb, size);
                    if (gap != null) {
                        tally.gap(gap);
                        records.add(record.put("gap", gap));
                        continue;
                    }
                    int tint = batch.tints[k];
                    if (tint >= 0 && Pixels.chromatic(tint) && Pixels.looksUntinted(argb)) {
                        argb = Pixels.tint(argb, tint);
                        tinted++;
                    }
                    int[] base = base(bases, batch.baseKeys[k]);
                    if (base != null && Pixels.uncovered(base, argb) >= BARE_BASE) {
                        argb = Pixels.over(base, argb);
                        composited++;
                    }
                    String sha = zip.add(Png.encode(argb, size, size));
                    tally.icon(sha);
                    records.add(record.put("png", sha));
                }
                held = write(sink, tally, held, records);
                tally.progress();
            }
            write(sink, held);
            finished = true;
        } finally {
            // The zip first: it needs no client thread, and releasing may wait on one that hangs.
            IOException unclosed = closesZip ? close(zip, sink) : null;
            if (drew) release(renderer);
            if (list != null) {
                for (String note : list.notes()) sink.note(note);
            }
            if (tally != null) tally.note(sink);
            if (tinted > 0) {
                sink.note("tinted " + tinted + " renders that came out grey with their GregTech material colour");
            }
            if (composited > 0) {
                sink.note("drew " + composited + " cells and capsules that showed only their contents over their empty"
                    + " container");
            }
            for (Map.Entry<String, String> trouble : unusableBases.entrySet()) {
                boolean capsule = trouble.getKey().startsWith(ItemFixes.CAPSULE);
                sink.note("the empty container " + describeBase(trouble.getKey()) + " cannot serve as a base ("
                    + trouble.getValue() + "); " + (capsule
                        ? "its capsules use the empty cell instead"
                        : "cells, and capsules without a base of their own, are kept as drawn"));
            }
            if (uninspected > 0) {
                sink.note(uninspected + " stacks could not be asked for a GregTech colour or a container; drawn"
                    + " without those fixes");
            }
            if (renderer != null && drew) noteRenderer(id(), renderer, sink);
            skipped.note(sink);
            if (finished && unclosed != null) throw unclosed;
        }
    }

    /** The empty container for a base key: a capsule's own meta 0, falling back to the empty cell (oracle). */
    private static int[] base(Map<String, int[]> bases, String key) {
        if (key == null) return null;
        int[] base = bases.get(key);
        if (base == null && key.startsWith(ItemFixes.CAPSULE)) base = bases.get(ItemFixes.CELL);
        return base;
    }

    private static String describeBase(String key) {
        return key.startsWith(ItemFixes.CAPSULE)
            ? key.substring(ItemFixes.CAPSULE.length()) + "@0"
            : ItemFixes.EMPTY_CELL + "@0";
    }

    /**
     * Writes a batch's records, or holds them while fewer than {@value Tally#NOTHING_DRAWN_FROM} stacks have been
     * drawn; once that many have, checks that some drew ({@link Tally#requireSomethingDrawn}) and writes what was
     * held. Returns what is still held, null once the check has passed.
     */
    static List<Json.Obj> write(Sink sink, Tally tally, List<Json.Obj> held, List<Json.Obj> records) {
        if (held == null) {
            write(sink, records);
            return null;
        }
        held.addAll(records);
        if (tally.drawn() < Tally.NOTHING_DRAWN_FROM) return held;
        tally.requireSomethingDrawn();
        write(sink, held);
        return null;
    }

    /** Writes records; a null list is nothing to write. */
    static void write(Sink sink, List<Json.Obj> records) {
        if (records == null) return;
        for (Json.Obj record : records) sink.write(record);
    }

    /** {@code registry@meta}, for the log. */
    static String subject(Json.Obj form) {
        return form.get("r") + "@" + form.get("m") + (form.get("nbt") != null ? " with NBT" : "");
    }

    /** Deletes the framebuffer and puts the glint back, on the client thread; a failure is logged, not thrown. */
    static void release(final Renderer renderer) {
        try {
            ClientJobs.call(new Callable<Void>() {

                @Override
                public Void call() {
                    renderer.release();
                    return null;
                }
            }, RELEASE_SECONDS, "releasing the icon framebuffer");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            Run.LOG.error("almanac: interrupted while releasing the icon framebuffer");
        } catch (Throwable t) {
            ClientJobs.fatal(t);
            Run.LOG.error("almanac: cannot release the icon framebuffer", t);
        }
    }

    /**
     * Finishes the zip. A failure is logged and noted and returned: the records already written name PNGs the
     * builder will not find, and it rejects them.
     */
    static IOException close(IconZip zip, Sink sink) {
        try {
            zip.close();
            return null;
        } catch (IOException e) {
            Run.LOG.error("almanac: cannot finish {}; the records naming its PNGs have none", zip.file(), e);
            sink.note("icons.zip could not be finished: " + e);
            return e;
        }
    }

    /** The renderer's notes: how animated textures were drawn, and the time spent drawing. */
    static void noteRenderer(String id, Renderer renderer, Sink sink) {
        String failure = renderer.pinFailure();
        if (failure != null) {
            sink.note("animated textures could not be pinned to their first frame (" + failure
                + "); animated icons show whichever frame was current");
        } else if (renderer.pinned() >= 0) {
            sink.note("drew " + renderer.pinned() + " animated textures at their first frame");
        }
        if (renderer.unpinned() > 0) {
            sink.note(renderer.unpinned() + " animated textures could not be pinned to their first frame");
        }
        Run.LOG.info("almanac: {}: {} ms on the client thread drawing", id,
            Long.valueOf(renderer.drawNanos() / 1_000_000L));
    }

    /** One batch as the client thread drew it, with what the fixes need to know of each stack. */
    static final class ItemBatch {

        final Renderer.Drawn drawn;
        /** Each stack's GregTech material colour, or -1. */
        final int[] tints;
        /** Each stack's container base key, or null. */
        final String[] baseKeys;
        /** Empty containers drawn in this batch: key → pixels, or null when unusable. */
        final Map<String, int[]> bases;
        /** Why each base of {@link #bases} that is null cannot serve. */
        final Map<String, String> unusable;
        final int uninspected;

        private ItemBatch(Renderer.Drawn drawn, int[] tints, String[] baseKeys, Map<String, int[]> bases,
            Map<String, String> unusable, int uninspected) {
            this.drawn = drawn;
            this.tints = tints;
            this.baseKeys = baseKeys;
            this.bases = bases;
            this.unusable = unusable;
            this.uninspected = uninspected;
        }

        /**
         * On the client thread: asks each stack for its GregTech colour and container, draws the empty containers
         * not drawn before ({@code known}), then draws the stacks.
         */
        static ItemBatch draw(Renderer renderer, ItemStack[] stacks, Set<String> known) {
            int n = stacks.length;
            int[] tints = new int[n];
            String[] baseKeys = new String[n];
            int uninspected = 0;
            Map<String, int[]> bases = new LinkedHashMap<String, int[]>();
            Map<String, String> unusable = new LinkedHashMap<String, String>();
            LinkedHashMap<String, ItemStack> wanted = new LinkedHashMap<String, ItemStack>();
            for (int k = 0; k < n; k++) {
                tints[k] = -1;
                try {
                    tints[k] = ItemFixes.gregtechColour(stacks[k]);
                    String key = ItemFixes.containerBase(stacks[k]);
                    baseKeys[k] = key;
                    if (key == null) continue;
                    want(key, known, wanted, bases, unusable);
                    if (key.startsWith(ItemFixes.CAPSULE)) want(ItemFixes.CELL, known, wanted, bases, unusable);
                } catch (Throwable t) {
                    ClientJobs.fatal(t);
                    uninspected++;
                }
            }
            drawBases(renderer, wanted, bases, unusable);
            return new ItemBatch(renderer.drawItems(stacks), tints, baseKeys, bases, unusable, uninspected);
        }

        private static void want(String key, Set<String> known, Map<String, ItemStack> wanted,
            Map<String, int[]> bases, Map<String, String> unusable) {
            if (known.contains(key) || wanted.containsKey(key) || bases.containsKey(key)) return;
            ItemStack stack = ItemFixes.baseStack(key);
            if (stack == null) {
                bases.put(key, null);
                unusable.put(key, "not registered in this game");
            } else {
                wanted.put(key, stack);
            }
        }

        /** Draws the empty containers, a batch at a time, and keeps those that draw a usable icon. */
        private static void drawBases(Renderer renderer, LinkedHashMap<String, ItemStack> wanted,
            Map<String, int[]> bases, Map<String, String> unusable) {
            List<String> keys = new ArrayList<String>(wanted.keySet());
            Layout layout = renderer.layout;
            for (int from = 0; from < keys.size(); from += layout.capacity) {
                int to = Math.min(keys.size(), from + layout.capacity);
                ItemStack[] stacks = new ItemStack[to - from];
                for (int i = from; i < to; i++) stacks[i - from] = wanted.get(keys.get(i));
                Renderer.Drawn drawn = renderer.drawItems(stacks);
                for (int j = 0; j < stacks.length; j++) {
                    String key = keys.get(from + j);
                    if (drawn.problems[j] != null) {
                        bases.put(key, null);
                        unusable.put(key, "its draw " + drawn.problems[j].kind);
                        continue;
                    }
                    int[] argb = Matte.cell(drawn.pixels, layout, j);
                    String gap = Gaps.classify(argb, layout.size);
                    bases.put(key, gap == null ? argb : null);
                    if (gap != null) unusable.put(key, "it draws as " + gap);
                }
            }
        }
    }
}
