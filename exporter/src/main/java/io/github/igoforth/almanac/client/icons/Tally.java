package io.github.igoforth.almanac.client.icons;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import io.github.igoforth.almanac.out.Sink;
import io.github.igoforth.almanac.run.Run;

/**
 * What an icon collector drew: icons, distinct PNGs, gaps by reason and failed draws by kind. It logs progress
 * every 5 s and the first {@value #LOGGED_FAILURES} failed draws in full (alu's error budget), then only counts
 * them, and turns the counts into the collector's notes.
 */
final class Tally {

    static final int LOGGED_FAILURES = 200;
    private static final long PROGRESS_NANOS = 5_000_000_000L;
    /** When the first this-many draws give no icon at all, the drawing itself does not work. */
    static final int NOTHING_DRAWN_FROM = 64;

    private final String id;
    private final String noun;
    private final int size;
    private final int total;
    private final long start = System.nanoTime();
    private long lastLog = start;
    private int drawn;
    private int icons;
    private int failures;
    private final Set<String> distinct = new HashSet<String>();
    private final LinkedHashMap<String, Integer> gaps = new LinkedHashMap<String, Integer>();
    private final LinkedHashMap<String, Integer> kinds = new LinkedHashMap<String, Integer>();

    /**
     * @param id    the collector, for the log
     * @param noun  what is drawn, plural: "stacks", "fluids"
     * @param total how many there are to draw
     */
    Tally(String id, String noun, int size, int total) {
        this.id = id;
        this.noun = noun;
        this.size = size;
        this.total = total;
        for (String reason : new String[] {Gaps.BLANK, Gaps.MAGENTA, Gaps.CHECKERBOARD, Gaps.ERROR}) {
            gaps.put(reason, Integer.valueOf(0));
        }
    }

    void icon(String sha256) {
        drawn++;
        icons++;
        distinct.add(sha256);
    }

    void gap(String reason) {
        drawn++;
        add(gaps, reason);
    }

    /** A draw that went wrong: the gap {@code error}, counted by kind, and logged while the budget lasts. */
    void failed(String subject, Renderer.Problem problem) {
        gap(Gaps.ERROR);
        add(kinds, problem.kind);
        failures++;
        if (failures <= LOGGED_FAILURES) {
            Run.LOG.warn("almanac: {}: {} could not be drawn: {}", id, subject, problem.detail);
        }
        if (failures == LOGGED_FAILURES) {
            Run.LOG.warn("almanac: {}: {} draws failed so far; further failures are counted in the notes only", id,
                Integer.valueOf(failures));
        }
    }

    int drawn() {
        return drawn;
    }

    int icons() {
        return icons;
    }

    void progress() {
        long now = System.nanoTime();
        if (now - lastLog < PROGRESS_NANOS) return;
        lastLog = now;
        Run.LOG.info("almanac: {} {} of {} drawn, {} gaps, {} s", id, Integer.valueOf(drawn), Integer.valueOf(total),
            Integer.valueOf(drawn - icons), Long.valueOf((now - start) / 1_000_000_000L));
    }

    /**
     * Stops a collector whose first {@value #NOTHING_DRAWN_FROM} or more draws gave no icon at all: the target, the
     * context or the state is wrong, and every record would be a gap. The collectors hold their records until this
     * has passed, so a collector it stops fails rather than publishing them.
     */
    void requireSomethingDrawn() {
        if (drawn < NOTHING_DRAWN_FROM || icons > 0) return;
        String why = "none of the first " + drawn + " " + noun + " drew anything (" + gapCounts()
            + "); the drawing does not reach the framebuffer, so the run stops rather than record every one as a gap";
        Run.LOG.error("almanac: {}: {}", id, why);
        throw new IllegalStateException(why);
    }

    /** "drew 61234 of 61234 stacks at 32 px: 60100 icons in 41000 distinct PNGs; gaps: 1000 blank, …", then kinds. */
    void note(Sink sink) {
        sink.note("drew " + drawn + " of " + total + " " + noun + " at " + size + " px: " + icons + " icons in "
            + distinct.size() + " distinct PNGs; gaps: " + gapCounts());
        for (Map.Entry<String, Integer> kind : kinds.entrySet()) {
            int n = kind.getValue().intValue();
            sink.note(n + (n == 1 ? " draw " : " draws ") + kind.getKey());
        }
    }

    private String gapCounts() {
        StringBuilder text = new StringBuilder();
        for (Map.Entry<String, Integer> gap : gaps.entrySet()) {
            if (text.length() > 0) text.append(", ");
            text.append(gap.getValue()).append(' ').append(gap.getKey());
        }
        return text.toString();
    }

    private static void add(Map<String, Integer> counts, String key) {
        Integer n = counts.get(key);
        counts.put(key, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
    }
}
