package io.github.igoforth.almanac.server;

import java.util.Collection;

import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;

/**
 * {@code ic2-crops} ({@code NaturalRecord}): every IC2 crop card as {@code <owner>:<name>}. A card computes its drop
 * in code from the crop tile, often at random, so drops are not facts a registry holds and are left out.
 */
final class Ic2Crops extends Registry {

    Ic2Crops() {
        super("ic2-crops", "ic2.api.crops.Crops", "crop");
    }

    @Override
    void entries(Sink sink) throws Exception {
        Object registry = Class.forName("ic2.api.crops.Crops").getField("instance").get(null);
        for (final Object card : (Collection<?>) call(registry, "getCrops")) {
            entry(sink, () -> {
                String[] attributes = (String[]) call(card, "attributes");
                return Json.obj().put("key", call(card, "owner") + ":" + call(card, "name")).put("in", Json.arr())
                    .put("out", Json.arr()).put("other", Json.arr())
                    .put("extra", Json.obj().put("display_name", String.valueOf(call(card, "displayName")))
                        .put("tier", call(card, "tier")).put("max_size", call(card, "maxSize"))
                        .put("attributes", attributes == null ? "" : String.join(",", attributes))
                        .put("drop_gain_chance", Integer.valueOf(chance(call(card, "dropGainChance")))));
            });
        }
    }
}
