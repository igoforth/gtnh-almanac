package io.github.igoforth.almanac.run;

import cpw.mods.fml.relauncher.Side;
import io.github.igoforth.almanac.out.Sink;

/**
 * One raw collector: it writes {@code <id>.jsonl.gz} records whose shape is the zod schema of the same id in
 * {@code packages/schema/src/raw/collectors.ts}. {@link Run} turns what happens into a status (DESIGN §12.2):
 * {@code absent} when {@link #present()} is false, {@code failed} when {@link #collect} throws before writing a
 * row, {@code partial} when it throws after writing rows or runs into its time limit, and {@code complete}
 * otherwise.
 */
public interface Collector {

    /** The collector id, which is also the file name and the schema key. */
    String id();

    /** The side this instance runs on. */
    Side side();

    /** Whether the mod or classes this collector reads are loaded. */
    boolean present();

    void collect(Sink sink) throws Exception;
}
