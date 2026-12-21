package io.github.igoforth.almanac.client.icons;

/**
 * Transparency from two drawings of one icon, ported from alu's {@code IconExport.matte}. The game draws items
 * for an opaque screen, and what its drawing leaves in the target's alpha channel means nothing: flat items wipe
 * it, glass squares it. So every icon is drawn on black and on white, and the difference says how much background
 * showed through each pixel. Averaged over the three channels, {@code alpha = 255 - (white - black)}; the colour
 * is the black drawing divided by that alpha. A fully transparent pixel is {@code 0}, so equal renders give equal
 * pixels and equal PNG bytes.
 */
final class Matte {

    private Matte() {}

    /** One pixel, ARGB, from its drawing on black and on white (both ARGB, alpha ignored). */
    static int pixel(int black, int white) {
        int br = (black >> 16) & 255, bg = (black >> 8) & 255, bb = black & 255;
        int through = ((white >> 16) & 255) - br + ((white >> 8) & 255) - bg + (white & 255) - bb;
        int a = 255 - (through + 1) / 3;
        if (a <= 0) return 0;
        if (a >= 255) return 0xFF000000 | (black & 0xFFFFFF);
        int r = Math.min(255, (br * 255 + a / 2) / a);
        int g = Math.min(255, (bg * 255 + a / 2) / a);
        int b = Math.min(255, (bb * 255 + a / 2) / a);
        return (a << 24) | (r << 16) | (g << 8) | b;
    }

    /**
     * Cell {@code k} of a batch read back from the target, as {@code size × size} ARGB pixels in rows from the top.
     *
     * @param drawn the whole target as OpenGL reads it: {@code layout.width × layout.height}, rows from the bottom
     */
    static int[] cell(int[] drawn, Layout layout, int k) {
        if (drawn.length != layout.width * layout.height) {
            throw new IllegalArgumentException(
                "a read-back of " + drawn.length + " pixels for a " + layout.width + "x" + layout.height + " target");
        }
        int size = layout.size;
        int x0 = layout.x(k), y0 = layout.y(k);
        int[] out = new int[size * size];
        for (int row = 0; row < size; row++) {
            int black = (y0 + size - 1 - row) * layout.width + x0;
            int white = black + layout.half * layout.width;
            for (int col = 0; col < size; col++) {
                out[row * size + col] = pixel(drawn[black + col], drawn[white + col]);
            }
        }
        return out;
    }
}
