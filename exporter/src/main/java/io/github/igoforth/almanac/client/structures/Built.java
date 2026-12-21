package io.github.igoforth.almanac.client.structures;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import io.github.igoforth.almanac.out.Json;

/**
 * One structure as built at one tier: the box's size, the controller's position in it, the controller's front
 * facing, the palette and the runs. Two tiers whose {@code Built} values are equal share one record.
 */
final class Built {

    static final List<String> FACINGS = Collections.unmodifiableList(
        Arrays.asList("north", "south", "east", "west", "up", "down"));

    final int sx, sy, sz;
    final int ox, oy, oz;
    final String facing;
    final List<BlockRef> palette;
    private final int[] runs;

    /** @throws IllegalArgumentException when the parts do not describe one valid box */
    Built(int sx, int sy, int sz, int ox, int oy, int oz, String facing, List<BlockRef> palette, int[] runs) {
        if (sx < 1 || sy < 1 || sz < 1) throw new IllegalArgumentException("a box of " + sx + "x" + sy + "x" + sz);
        if (ox < 0 || ox >= sx || oy < 0 || oy >= sy || oz < 0 || oz >= sz) {
            throw new IllegalArgumentException("the controller at " + ox + "," + oy + "," + oz + " is outside the box");
        }
        if (!FACINGS.contains(facing)) throw new IllegalArgumentException("a facing of " + facing);
        if (palette.isEmpty() || !BlockRef.AIR.equals(palette.get(0))) {
            throw new IllegalArgumentException("a palette that does not start with air");
        }
        Runs.check(runs, (long) sx * sy * sz, palette.size());
        this.sx = sx;
        this.sy = sy;
        this.sz = sz;
        this.ox = ox;
        this.oy = oy;
        this.oz = oz;
        this.facing = facing;
        this.palette = Collections.unmodifiableList(new ArrayList<BlockRef>(palette));
        this.runs = runs.clone();
    }

    int[] runs() {
        return runs.clone();
    }

    /** Puts {@code size}, {@code origin}, {@code facing}, {@code palette} and {@code runs} into {@code record}. */
    Json.Obj into(Json.Obj record) {
        List<Object> refs = Json.arr();
        for (BlockRef ref : palette) refs.add(ref.json());
        return record
            .put("size", triple(sx, sy, sz))
            .put("origin", triple(ox, oy, oz))
            .put("facing", facing)
            .put("palette", refs)
            .put("runs", Runs.json(runs));
    }

    private static List<Object> triple(int a, int b, int c) {
        List<Object> out = Json.arr();
        out.add(Integer.valueOf(a));
        out.add(Integer.valueOf(b));
        out.add(Integer.valueOf(c));
        return out;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof Built)) return false;
        Built b = (Built) other;
        return sx == b.sx && sy == b.sy && sz == b.sz && ox == b.ox && oy == b.oy && oz == b.oz
            && facing.equals(b.facing) && palette.equals(b.palette) && Arrays.equals(runs, b.runs);
    }

    @Override
    public int hashCode() {
        int h = Arrays.hashCode(new int[] { sx, sy, sz, ox, oy, oz });
        h = h * 31 + facing.hashCode();
        h = h * 31 + palette.hashCode();
        return h * 31 + Arrays.hashCode(runs);
    }
}
