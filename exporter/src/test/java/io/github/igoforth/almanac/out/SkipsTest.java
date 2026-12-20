package io.github.igoforth.almanac.out;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;

class SkipsTest {

    @Test
    void notesSkipsWithCounts() {
        final List<String> notes = new ArrayList<String>();
        Sink sink = new Sink() {

            @Override
            public void write(Json.Obj record) {}

            @Override
            public void note(String text) {
                notes.add(text);
            }
        };
        Skips skips = new Skips("recipe");
        skips.add("mEnabled false or mDuration < 0");
        skips.add("no output");
        skips.add("no output");
        skips.note(sink);
        assertEquals("skipped 1 recipe with mEnabled false or mDuration < 0", notes.get(0));
        assertEquals("skipped 2 recipes with no output", notes.get(1));
    }

    @Test
    void countsUnexpectedThrowsByClass() {
        final List<String> notes = new ArrayList<String>();
        Sink sink = new Sink() {

            @Override
            public void write(Json.Obj record) {}

            @Override
            public void note(String text) {
                notes.add(text);
            }
        };
        Skips skips = new Skips("fluid");
        skips.threw(new NullPointerException());
        skips.threw(new NullPointerException("again"));
        skips.threw(new ClassCastException());
        skips.note(sink);
        assertEquals("skipped 2 fluids with a reading that threw java.lang.NullPointerException", notes.get(0));
        assertEquals("skipped 1 fluid with a reading that threw java.lang.ClassCastException", notes.get(1));
    }
}
