package io.github.igoforth.almanac.client.blocks;

/**
 * The average colour of a block texture, by alu's rule: only the first square of the image counts (an animated
 * texture is its frames stacked, and the first one is enough), a pixel counts when its alpha is at least 128, and a
 * texture with fewer than half of that square's pixels counted has no colour. Channels are averaged separately and
 * rounded down.
 */
public final class TextureColour {

    /** No colour: the square is empty or less than half opaque. */
    public static final int NONE = -1;
    /** The smallest alpha of a pixel that counts. */
    public static final int OPAQUE = 128;

    private TextureColour() {}

    /**
     * The average {@code 0xRRGGBB} of {@code argb}, a {@code width} by {@code height} image in rows from the top
     * (as {@code BufferedImage.getRGB(0, 0, width, height, null, 0, width)} returns it), or {@link #NONE}.
     */
    public static int average(int[] argb, int width, int height) {
        if (width < 0 || height < 0 || argb.length < (long) width * height) {
            throw new IllegalArgumentException("an image of " + width + "x" + height + " with " + argb.length + " pixels");
        }
        int size = Math.min(width, height);
        long r = 0, g = 0, b = 0, count = 0;
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                int pixel = argb[y * width + x];
                if (pixel >>> 24 < OPAQUE) continue;
                r += (pixel >> 16) & 0xFF;
                g += (pixel >> 8) & 0xFF;
                b += pixel & 0xFF;
                count++;
            }
        }
        if (count == 0 || count < (long) size * size / 2) return NONE;
        return (int) (r / count) << 16 | (int) (g / count) << 8 | (int) (b / count);
    }
}
