package io.github.igoforth.almanac.client;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.run.Collector;

/**
 * {@code nei-pages} ({@code NeiPageRecord}): every NEI recipe page, with how it was read. It runs after
 * {@code nei-recipes} and writes the pages that pass read; when {@code almanac.only} leaves {@code nei-recipes} out,
 * it reads the pages itself and only counts their recipes.
 */
final class NeiPages implements Collector {

    private final NeiPass pass;

    NeiPages(NeiPass pass) {
        this.pass = pass;
    }

    @Override
    public String id() {
        return "nei-pages";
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
    public void collect(Sink sink) {
        boolean ownPass = !pass.done();
        if (ownPass) {
            try {
                pass.read(null);
            } finally {
                pass.notes(sink);
            }
        }
        int truncated = 0;
        for (Json.Obj page : pass.pages()) {
            if (Boolean.TRUE.equals(page.get("truncated"))) truncated++;
            sink.write(page);
        }
        if (truncated > 0) {
            sink.note(truncated + " pages are truncated; " + (ownPass ? "the notes above" : "nei-recipes' notes")
                + " say why");
        }
    }
}
