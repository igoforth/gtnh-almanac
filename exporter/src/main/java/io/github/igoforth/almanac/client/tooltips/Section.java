package io.github.igoforth.almanac.client.tooltips;

import java.util.ArrayList;
import java.util.List;

/**
 * One part of a ChromaticTooltips tooltip: where it sits ({@code header}, {@code body} or {@code footer}), which
 * enricher made it ({@code ""} for components added after the sections were built), and its text, top to bottom.
 */
final class Section {

    final String place;
    final String id;
    final List<String> lines;

    Section(String place, String id) {
        this(place, id, new ArrayList<String>());
    }

    Section(String place, String id, List<String> lines) {
        this.place = place;
        this.id = id;
        this.lines = lines;
    }
}
