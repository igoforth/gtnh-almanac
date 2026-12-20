package io.github.igoforth.almanac.out;

import java.util.LinkedHashMap;
import java.util.Map;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

/** Counts records a collector left out, by reason, and turns the counts into notes such as "skipped 3 recipes with …". */
public final class Skips {

    private static final Logger LOG = LogManager.getLogger("gtnhalmanac");

    private final String noun;
    private final LinkedHashMap<String, Integer> counts = new LinkedHashMap<String, Integer>();

    /** @param noun what is skipped, singular: "recipe", "member", "machine" */
    public Skips(String noun) {
        this.noun = noun;
    }

    public void add(String reason) {
        Integer n = counts.get(reason);
        counts.put(reason, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
    }

    /**
     * Counts a record whose reading threw something unexpected, so one broken record costs only itself. The first
     * throw of each class is logged with its stack trace.
     */
    public void threw(Throwable e) {
        String reason = "a reading that threw " + e.getClass().getName();
        if (!counts.containsKey(reason)) LOG.warn("almanac: skipping a {} whose reading threw", noun, e);
        add(reason);
    }

    public boolean isEmpty() {
        return counts.isEmpty();
    }

    public void note(Sink sink) {
        for (Map.Entry<String, Integer> entry : counts.entrySet()) {
            int n = entry.getValue().intValue();
            sink.note("skipped " + n + " " + noun + (n == 1 ? "" : "s") + " with " + entry.getKey());
        }
    }
}
