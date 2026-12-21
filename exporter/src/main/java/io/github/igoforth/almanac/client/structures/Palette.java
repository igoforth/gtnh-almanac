package io.github.igoforth.almanac.client.structures;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The palette of one built structure: entry 0 is air, and every other block gets the next index the first time
 * the encoding order meets it, so equal structures get equal palettes.
 */
final class Palette {

    private final List<BlockRef> entries = new ArrayList<BlockRef>();
    private final Map<BlockRef, Integer> indices = new HashMap<BlockRef, Integer>();

    Palette() {
        entries.add(BlockRef.AIR);
        indices.put(BlockRef.AIR, Integer.valueOf(0));
    }

    /** The index of {@code (r, m)} with no item form, added at the end when new. */
    int indexOf(String r, int m) {
        return indexOf(r, m, null, 0);
    }

    /** The index of block {@code (r, m)} placed by item {@code (itemR, itemM)}, added at the end when new. */
    int indexOf(String r, int m, String itemR, int itemM) {
        BlockRef ref = new BlockRef(r, m, itemR, itemM);
        Integer known = indices.get(ref);
        if (known != null) return known.intValue();
        int index = entries.size();
        entries.add(ref);
        indices.put(ref, Integer.valueOf(index));
        return index;
    }

    int size() {
        return entries.size();
    }

    List<BlockRef> entries() {
        return Collections.unmodifiableList(new ArrayList<BlockRef>(entries));
    }
}
