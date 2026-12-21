package io.github.igoforth.almanac.client.icons;

/**
 * The oracle's two corrections to a render, as pure functions over ARGB pixels (non-premultiplied, fully
 * transparent pixels are {@code 0}):
 * <ul>
 * <li>the GregTech tint: a render that came out grey although its item has a material colour gets that colour
 * multiplied in ({@link #looksUntinted}, {@link #chromatic}, {@link #tint});</li>
 * <li>the empty base: a cell or capsule that drew only its contents is laid over its empty container
 * ({@link #uncovered}, {@link #over}).</li>
 * </ul>
 * Integer arithmetic only, so the same pixels give the same bytes on every JDK.
 */
final class Pixels {

    /** A channel spread up to this is grey. */
    private static final int NEUTRAL = 10;

    private Pixels() {}

    /** Whether more than 85% of the visible pixels are grey: the oracle's test for a render its tint never reached. */
    static boolean looksUntinted(int[] argb) {
        int visible = 0, neutral = 0;
        for (int p : argb) {
            if ((p >>> 24) == 0) continue;
            visible++;
            if (spread(p) <= NEUTRAL) neutral++;
        }
        return visible > 0 && neutral * 100 > visible * 85;
    }

    /**
     * Whether an RGB colour is a hue rather than a grey. A grey tint is not applied: on a grey render it cannot be
     * told from one the game already tinted, and applying it twice darkens the icon.
     */
    static boolean chromatic(int rgb) {
        return spread(rgb) > NEUTRAL;
    }

    private static int spread(int rgb) {
        int r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
        return Math.max(r, Math.max(g, b)) - Math.min(r, Math.min(g, b));
    }

    /** Every visible pixel multiplied by {@code rgb}, alpha kept (the oracle's {@code applyMissingItemTint}). */
    static int[] tint(int[] argb, int rgb) {
        int tr = (rgb >> 16) & 255, tg = (rgb >> 8) & 255, tb = rgb & 255;
        int[] out = new int[argb.length];
        for (int i = 0; i < argb.length; i++) {
            int p = argb[i];
            int a = p >>> 24;
            if (a == 0) continue;
            int r = ((p >> 16) & 255) * tr / 255;
            int g = ((p >> 8) & 255) * tg / 255;
            int b = (p & 255) * tb / 255;
            out[i] = (a << 24) | (r << 16) | (g << 8) | b;
        }
        return out;
    }

    /**
     * The share of {@code base}'s visible pixels that {@code top} leaves fully transparent, 0 when the base shows
     * nothing. A render that already holds its container covers nearly all of the empty container; one that drew
     * only the contents leaves the container's outline uncovered.
     */
    static double uncovered(int[] base, int[] top) {
        checkSameSize(base, top);
        int visible = 0, bare = 0;
        for (int i = 0; i < base.length; i++) {
            if ((base[i] >>> 24) == 0) continue;
            visible++;
            if ((top[i] >>> 24) == 0) bare++;
        }
        return visible == 0 ? 0.0 : (double) bare / visible;
    }

    /** {@code top} drawn over {@code base}: Porter-Duff source-over on non-premultiplied pixels. */
    static int[] over(int[] base, int[] top) {
        checkSameSize(base, top);
        int[] out = new int[base.length];
        for (int i = 0; i < base.length; i++) out[i] = over(base[i], top[i]);
        return out;
    }

    static int over(int base, int top) {
        int ta = top >>> 24;
        if (ta == 255) return top;
        if (ta == 0) return base;
        int ba = base >>> 24;
        int rest = 255 - ta;
        // Alpha scaled by 255: the top's share plus what of the base shows through it.
        int scaled = ta * 255 + ba * rest;
        int a = (scaled + 127) / 255;
        if (a == 0) return 0;
        int r = (((top >> 16) & 255) * ta * 255 + ((base >> 16) & 255) * ba * rest + scaled / 2) / scaled;
        int g = (((top >> 8) & 255) * ta * 255 + ((base >> 8) & 255) * ba * rest + scaled / 2) / scaled;
        int b = ((top & 255) * ta * 255 + (base & 255) * ba * rest + scaled / 2) / scaled;
        return (a << 24) | (r << 16) | (g << 8) | b;
    }

    private static void checkSameSize(int[] base, int[] top) {
        if (base.length != top.length) {
            throw new IllegalArgumentException("images of " + base.length + " and " + top.length + " pixels");
        }
    }
}
