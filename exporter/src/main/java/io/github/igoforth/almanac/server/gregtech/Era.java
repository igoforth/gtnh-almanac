package io.github.igoforth.almanac.server.gregtech;

import io.github.igoforth.almanac.out.Sink;

/**
 * One GregTech API era's reader for {@code gregtech-maps} (DESIGN §12.6). Each era lives in its own source set,
 * compiled against that era's GT dev jar, and is loaded only after its marker class is found.
 */
public interface Era {

    /** Writes a {@code map} record per recipe map, each followed by the {@code recipe} records of that map. */
    void collect(Sink sink);
}
