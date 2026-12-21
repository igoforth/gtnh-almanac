package io.github.igoforth.almanac.client.icons;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Callable;

import net.minecraftforge.fluids.Fluid;
import net.minecraftforge.fluids.FluidRegistry;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.out.Skips;
import io.github.igoforth.almanac.run.Collector;
import io.github.igoforth.almanac.run.Run;

/**
 * {@code fluid-icons} ({@code FluidIconRecord}): one record per registered fluid, by name in sorted order, naming
 * the PNG of its icon ({@code {"fluid", "png"}}) or the gap it is ({@code {"fluid", "gap"}}). The icon is the
 * oracle's: the fluid's still icon from the block atlas tinted by its colour, here filling the cell and drawn on
 * black and on white like the items, with blending on, so a translucent fluid keeps its alpha. As in a screen, the
 * alpha test drops texels at 10% opacity or less. A fluid with no icon is {@code blank}. It runs after
 * {@code icons} and finishes the shared {@link IconZip} whatever happens once it runs.
 */
public final class FluidIcons implements Collector {

    private final IconZip zip;
    private final int size;

    public FluidIcons(IconZip zip, int size) {
        this.zip = zip;
        this.size = size;
    }

    @Override
    public String id() {
        return "fluid-icons";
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
    public void collect(Sink sink) throws Exception {
        Renderer renderer = null;
        Tally tally = null;
        Skips skipped = new Skips("fluid");
        int iconless = 0;
        boolean drew = false;
        boolean finished = false;
        try {
            Icons.checkSize(size);
            List<String> names = new ArrayList<String>(FluidRegistry.getRegisteredFluids().keySet());
            Collections.sort(names);
            List<Fluid> fluids = new ArrayList<Fluid>(names.size());
            for (String name : names) {
                Fluid fluid = FluidRegistry.getFluid(name);
                if (fluid == null) {
                    skipped.add("a registered name that gives no fluid");
                } else if (fluid.getName() == null || fluid.getName().isEmpty()) {
                    skipped.add("no name");
                } else {
                    fluids.add(fluid);
                }
            }
            renderer = new Renderer(size, false);
            final Renderer target = renderer;
            Layout layout = renderer.layout;
            tally = new Tally(id(), "fluids", size, fluids.size());
            Run.LOG.info("almanac: fluid-icons: drawing {} fluids at {} px", Integer.valueOf(fluids.size()),
                Integer.valueOf(size));
            // Records wait here until enough fluids were drawn to tell whether drawing works at all.
            List<Json.Obj> held = new ArrayList<Json.Obj>();
            for (int first = 0; first < fluids.size(); first += layout.capacity) {
                final Fluid[] batch = fluids.subList(first, Math.min(fluids.size(), first + layout.capacity))
                    .toArray(new Fluid[0]);
                final boolean[] noIcon = new boolean[batch.length];
                drew = true;
                Renderer.Drawn drawn = ClientJobs.call(new Callable<Renderer.Drawn>() {

                    @Override
                    public Renderer.Drawn call() {
                        return target.drawFluids(batch, noIcon);
                    }
                }, Icons.BATCH_SECONDS, "a batch of " + batch.length + " fluid icons");

                List<Json.Obj> records = new ArrayList<Json.Obj>(batch.length);
                for (int k = 0; k < batch.length; k++) {
                    String name = batch[k].getName();
                    Json.Obj record = Json.obj().put("fluid", name);
                    Renderer.Problem problem = drawn.problems[k];
                    if (problem != null) {
                        tally.failed(name, problem);
                        records.add(record.put("gap", Gaps.ERROR));
                        continue;
                    }
                    if (noIcon[k]) {
                        iconless++;
                        tally.gap(Gaps.BLANK);
                        records.add(record.put("gap", Gaps.BLANK));
                        continue;
                    }
                    int[] argb = Matte.cell(drawn.pixels, layout, k);
                    String gap = Gaps.classify(argb, size);
                    if (gap != null) {
                        tally.gap(gap);
                        records.add(record.put("gap", gap));
                        continue;
                    }
                    String sha = zip.add(Png.encode(argb, size, size));
                    tally.icon(sha);
                    records.add(record.put("png", sha));
                }
                held = Icons.write(sink, tally, held, records);
                tally.progress();
            }
            Icons.write(sink, held);
            finished = true;
        } finally {
            // The zip first: it needs no client thread, and releasing may wait on one that hangs.
            IOException unclosed = Icons.close(zip, sink);
            if (drew) Icons.release(renderer);
            if (tally != null) tally.note(sink);
            if (iconless > 0) {
                sink.note(iconless + " fluids have no icon (getIcon(stack) and getStillIcon() are null); recorded as"
                    + " blank");
            }
            if (renderer != null && drew) Icons.noteRenderer(id(), renderer, sink);
            skipped.note(sink);
            if (finished && unclosed != null) throw unclosed;
        }
    }
}
