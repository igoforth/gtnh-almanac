package io.github.igoforth.almanac.client.icons;

/**
 * Decides whether a render is an icon or a gap ({@code IconGap} in {@code packages/schema/src/raw/collectors.ts}),
 * the oracle's blank and magenta filter made exact. {@code error} (a draw that threw) is decided by the renderer;
 * this looks only at pixels:
 * <ul>
 * <li>{@code blank}: no pixel is visible;</li>
 * <li>{@code checkerboard}: the game's missing texture as a flat item shows it, a 2 × 2 checker of magenta
 * {@code (248, 0, 248)} and black over the drawn area ({@code TextureUtil.missingTextureData});</li>
 * <li>{@code magenta}: the same two colours make up the render in another arrangement, a block drawn in 3D with
 * the missing texture on its faces for example.</li>
 * </ul>
 * Lighting and tints scale the missing texture's magenta but keep its green at 0, and keep black black, so both
 * classes are tested by shape rather than by exact value. The oracle dropped any render that was half bright
 * magenta; here the black half of the pattern is required too, because a greyscale texture tinted pure magenta
 * (GregTech's magenta dye fluids, for one) is a real icon and has no black.
 */
final class Gaps {

    static final String BLANK = "blank";
    static final String MAGENTA = "magenta";
    static final String CHECKERBOARD = "checkerboard";
    static final String ERROR = "error";

    /** Alpha from which a pixel counts as one of the missing texture's colours; that texture is opaque. */
    private static final int OPAQUE = 192;

    private Gaps() {}

    /**
     * The gap a render is, or {@code null} when it is an icon.
     *
     * @param argb {@code size × size} ARGB pixels, rows from the top
     */
    static String classify(int[] argb, int size) {
        if (size <= 0 || argb.length != size * size) {
            throw new IllegalArgumentException(argb.length + " pixels for a " + size + " px cell");
        }
        int visible = 0, magenta = 0, black = 0;
        int x0 = size, y0 = size, x1 = -1, y1 = -1;
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                int p = argb[y * size + x];
                if ((p >>> 24) == 0) continue;
                visible++;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
                if (missingMagenta(p)) magenta++;
                else if (missingBlack(p)) black++;
            }
        }
        if (visible == 0) return BLANK;
        // The pattern covers at least three quarters of what is visible, and each colour at least a fifth.
        boolean pattern = (magenta + black) * 4 >= visible * 3 && magenta * 5 >= visible && black * 5 >= visible;
        if (!pattern) return null;
        return checkerboard(argb, size, x0, y0, x1, y1) ? CHECKERBOARD : MAGENTA;
    }

    /** The missing texture's magenta, however lit or tinted: no green, red and blue alike and not dark. */
    static boolean missingMagenta(int p) {
        if ((p >>> 24) < OPAQUE) return false;
        int r = (p >> 16) & 255, g = (p >> 8) & 255, b = p & 255;
        int high = Math.max(r, b);
        return g <= 16 && r >= 64 && b >= 64 && Math.abs(r - b) <= high / 8 + 8;
    }

    /** The missing texture's black. */
    static boolean missingBlack(int p) {
        if ((p >>> 24) < OPAQUE) return false;
        int r = (p >> 16) & 255, g = (p >> 8) & 255, b = p & 255;
        return r <= 16 && g <= 16 && b <= 16;
    }

    /**
     * Whether the visible area {@code [x0, x1] × [y0, y1]} is split into quadrants with one colour on one diagonal
     * and the other colour on the other, each quadrant at least 85% its colour. Either phase counts, so a renderer
     * that mirrors the texture still matches.
     */
    private static boolean checkerboard(int[] argb, int size, int x0, int y0, int x1, int y1) {
        int w = x1 - x0 + 1, h = y1 - y0 + 1;
        if (w < 2 || h < 2) return false;
        int midX = x0 + w / 2, midY = y0 + h / 2;
        // Diagonal 0 holds the top-left and bottom-right quadrants, diagonal 1 the other two.
        int[] cells = new int[2];
        int[] magenta = new int[2];
        int[] black = new int[2];
        for (int y = y0; y <= y1; y++) {
            for (int x = x0; x <= x1; x++) {
                int d = (x >= midX) == (y >= midY) ? 0 : 1;
                cells[d]++;
                int p = argb[y * size + x];
                if (missingMagenta(p)) magenta[d]++;
                else if (missingBlack(p)) black[d]++;
            }
        }
        return (mostly(magenta[0], cells[0]) && mostly(black[1], cells[1]))
            || (mostly(black[0], cells[0]) && mostly(magenta[1], cells[1]));
    }

    private static boolean mostly(int hits, int cells) {
        return cells > 0 && hits * 20 >= cells * 17;
    }
}
