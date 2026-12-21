package io.github.igoforth.almanac.client.structures;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The tiers of one controller grouped by the structure they build: tiers with equal structures share a group,
 * whether or not they are adjacent. Groups keep the order of their first tier, and tiers their order of arrival.
 */
final class TierGroups {

    private final LinkedHashMap<Built, List<Integer>> groups = new LinkedHashMap<Built, List<Integer>>();

    void add(int tier, Built built) {
        List<Integer> tiers = groups.get(built);
        if (tiers == null) {
            tiers = new ArrayList<Integer>();
            groups.put(built, tiers);
        }
        tiers.add(Integer.valueOf(tier));
    }

    boolean isEmpty() {
        return groups.isEmpty();
    }

    List<Map.Entry<Built, List<Integer>>> entries() {
        return new ArrayList<Map.Entry<Built, List<Integer>>>(groups.entrySet());
    }
}
