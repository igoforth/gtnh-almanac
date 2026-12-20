package io.github.igoforth.almanac.out;

/** Where a collector puts its records and its notes (DESIGN §7, §12.2). */
public interface Sink {

    /**
     * Appends one record as a JSONL line.
     *
     * @throws LimitReached when the collector has run past its {@code almanac.limit.<id>}
     */
    void write(Json.Obj record);

    /** Adds a line of text to the collector's {@code notes} in {@code run.json}. */
    void note(String text);
}
